"""Read domain, Cloudflare, rice cooker and private NAS data as Progress PDM."""
import argparse
import json
import math
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from time import monotonic
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, build_opener

UTC = timezone.utc
TRANSFER = "cloudflare_account_http_data_transfer_month_to_date_bytes"
INTERVALS = {"domain": 3600, "cloudflare": 120, "rice-cooker": 10, "nas": 30}
RICE_STATES = {
    "Waiting": "待机", "Running": "烹饪中", "AutoKeepWarm": "保温",
    "PreCook": "预约中", "Stop": "已停止", "Unknown": "状态未知",
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


http = build_opener(NoRedirect)


def timestamp(value):
    result = datetime.fromisoformat(value)
    if result.tzinfo is None:
        raise ValueError("timestamp requires a UTC offset")
    return result.astimezone(UTC)


def read_url(url):
    with http.open(url, timeout=5) as response:
        body = response.read(2 * 1024 * 1024 + 1)
    if len(body) > 2 * 1024 * 1024:
        raise ValueError("source response exceeds 2 MiB")
    return body.decode("utf-8")


def source_url(value):
    url = urlparse(value)
    if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError("source URL must be HTTP(S) without credentials, query or fragment")
    return value


def metric(id, name, kind, **values):
    return {"id": id, "name": name, "kind": kind, **values}


def traffic_metrics(used, budget, demo=False):
    label = " · 示例" if demo else ""
    result = [metric("traffic", "Cloudflare 本月已传输" + label, "gauge", value=used, unit="By")]
    if budget is not None:
        remaining = max(0, budget - used)
        result.append(metric(
            "budget", "Cloudflare 自定流量预算剩余" + label, "range",
            value=remaining, max=budget, unit="By", meaning="remaining",
        ))
    return result


def rice_metrics(now, phase, seconds, demo=False):
    label = "米家小饭煲" + (" · 示例" if demo else "")
    if phase == "Running" and type(seconds) is int and seconds > 0:
        return [metric(
            "cooker", label, "time_range", end=(now + timedelta(seconds=seconds)).isoformat(),
            status="running",
        )]
    return [metric("cooker", label, "state", value=RICE_STATES.get(phase, "状态未知"))]


def real_sources(config):
    sources = {}
    if "domain" in config:
        entry = config["domain"]
        domain = entry["name"]
        if not re.fullmatch(r"[A-Za-z0-9.-]{1,180}", domain):
            raise ValueError("invalid domain name")
        end = timestamp(entry["expires_at"]).isoformat()
        sources["domain"] = lambda now: [metric("expiry", domain + " 续费", "time_range", end=end)]

    if "cloudflare" in config:
        from prometheus_client.parser import text_string_to_metric_families

        entry = config["cloudflare"]
        exporter, account = source_url(entry["metrics_url"]), entry["account"]
        if not isinstance(account, str) or not account:
            raise ValueError("Cloudflare exporter requires an account label")
        budget = entry.get("budget_bytes")
        if budget is not None and (type(budget) is not int or budget <= 0):
            raise ValueError("budget_bytes must be a positive integer")

        def cloudflare(now):
            values = [
                s.value for family in text_string_to_metric_families(read_url(exporter))
                for s in family.samples if s.name == TRANSFER and s.labels.get("account") == account
            ]
            if len(values) != 1 or not math.isfinite(values[0]) or values[0] < 0:
                raise ValueError("Cloudflare monthly sample missing or invalid")
            return traffic_metrics(values[0], budget)

        sources["cloudflare"] = cloudflare

    if "rice-cooker" in config:
        from miio import DeviceException, MultiCooker

        entry = config["rice-cooker"]
        token = os.environ["PROGRESS_RICE_COOKER_TOKEN"]
        if not re.fullmatch(r"[0-9a-fA-F]{32}", token):
            raise ValueError("PROGRESS_RICE_COOKER_TOKEN must encode 16 bytes")
        device = MultiCooker(entry["ip"], token, timeout=2, model="chunmi.cooker.eh1")

        def rice_cooker(now):
            try:
                sample = device.status()
            except DeviceException as cause:
                raise ValueError("rice cooker did not respond") from cause
            return rice_metrics(datetime.now(UTC), sample.mode.name, sample.data.get("t_left"))

        sources["rice-cooker"] = rice_cooker

    if "nas" in config:
        entry = config["nas"]
        url, group, name = source_url(entry["gatus_status_url"]), entry["group"], entry["name"]

        def nas(now):
            rows = json.loads(read_url(url))
            row = next((r for r in rows if r.get("group") == group and r.get("name") == name), None)
            if not row or not row.get("results"):
                raise ValueError("NAS monitor has no samples")
            newest = max(row["results"], key=lambda r: timestamp(r["timestamp"]))
            checked = timestamp(newest["timestamp"])
            if not -30 <= (now - checked).total_seconds() <= 180 or type(newest.get("success")) is not bool:
                raise ValueError("NAS monitor sample unavailable or stale")
            return [metric(
                "nas", "NAS 状态", "state",
                value="可访问" if newest["success"] else "不可访问",
                observed_at=checked.isoformat(), stale_after=180,
            )]

        sources["nas"] = nas

    if not sources or set(config) - set(sources):
        raise ValueError("configure one or more sources from domain, cloudflare, rice-cooker, nas")
    return sources


def demo_sources():
    start = datetime.now(UTC)
    expiry = (start + timedelta(days=37)).isoformat()
    dinner = start + timedelta(minutes=28)
    return {
        "domain": lambda now: [metric("expiry", "域名续费 · 示例", "time_range", end=expiry)],
        "cloudflare": lambda now: traffic_metrics(3 * 2**30, 10 * 2**30, demo=True),
        "rice-cooker": lambda now: rice_metrics(
            now, "Running" if now < dinner else "AutoKeepWarm",
            max(0, math.ceil((dinner - now).total_seconds())), demo=True,
        ),
        "nas": lambda now: [metric("nas", "NAS 状态 · 示例", "state", value="可访问")],
    }


class Feed:
    def __init__(self, read, interval):
        self.read = read
        self.interval = interval
        self.lock = Lock()
        self.expires = 0

    def get(self):
        with self.lock:
            if monotonic() < self.expires:
                return self.latest
            now = datetime.now(UTC)
            try:
                records = self.read(now)
                for item in records:
                    item.setdefault("observed_at", now.isoformat())
                    item.setdefault("stale_after", self.interval * 3)
                self.latest = (200, {"metrics": records})
                self.expires = monotonic() + self.interval
            except (URLError, OSError, ValueError, TypeError, KeyError, AttributeError) as error:
                print(f"Source unavailable ({type(error).__name__})", file=sys.stderr)
                self.latest = (503, {"error": "source_unavailable"})
                self.expires = monotonic() + 5
            return self.latest


class Handler(SimpleHTTPRequestHandler):
    def allowed_host(self):
        # Keep loopback feeds out of DNS-rebound browser origins.
        port = self.server.server_port
        if self.headers.get("Host") in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return True
        self.send_error(403)
        return False

    def do_GET(self):
        if not self.allowed_host():
            return
        if self.path.startswith("/sources/"):
            feed = self.server.feeds.get(self.path.removeprefix("/sources/"))
            status, payload = feed.get() if feed else (404, {"error": "not_found"})
            body = json.dumps(payload, allow_nan=False, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.server.web_root is not None:
            super().do_GET()
        else:
            self.send_error(404)

    def do_HEAD(self):
        if self.allowed_host():
            if self.server.web_root is not None and not self.path.startswith("/sources/"):
                super().do_HEAD()
            else:
                self.send_error(404)

    def list_directory(self, path):
        self.send_error(404)
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--demo", action="store_true")
    mode.add_argument("--config", type=Path)
    parser.add_argument("--web-root", type=Path, help="compiled Progress dist directory")
    parser.add_argument("--port", type=int, default=5201)
    args = parser.parse_args()
    if args.web_root is not None and not (args.web_root / "index.html").is_file():
        parser.error("--web-root 必须指向已构建的 Progress")
    try:
        sources = demo_sources() if args.demo else real_sources(json.loads(args.config.read_text(encoding="utf-8")))
    except (OSError, ImportError, ValueError, TypeError, KeyError) as error:
        parser.error(f"无法读取数据源配置 ({type(error).__name__})")
    with ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=args.web_root)) as server:
        server.feeds = {name: Feed(read, INTERVALS[name]) for name, read in sources.items()}
        server.web_root = args.web_root
        for name in sources:
            print(f"http://127.0.0.1:{server.server_port}/sources/{name}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
