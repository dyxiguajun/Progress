"""Optional offline UI checks: pnpm build, then python tests/web_interactions.py.

Requires Playwright for Python and Chromium (or set PLAYWRIGHT_CHANNEL=chrome).
Serves the built assets in memory; no app server, live accounts or external requests.
"""

import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


DIST = Path(__file__).resolve().parents[1] / "dist"
ORIGIN = "https://progress.test"


def serve(route):
    url = urlsplit(route.request.url)
    asset = (DIST / (url.path.lstrip("/") or "index.html")).resolve()
    if url.netloc == "progress.test" and asset.is_relative_to(DIST) and asset.is_file():
        route.fulfill(path=asset)
    else:
        route.fulfill(status=404, body="")


def check(browser, width, reduced=False):
    small = width <= 680
    page = browser.new_page(
        viewport={"width": width, "height": 760},
        has_touch=small,
        color_scheme="light",
        reduced_motion="reduce" if reduced else "no-preference",
        service_workers="block",
    )
    failures = []
    page.on("pageerror", lambda error: failures.append(error.stack))
    page.route("**/*", serve)
    page.goto(ORIGIN)
    wallpaper = page.locator("body > .xigua-wallpaper:first-child")
    expect(wallpaper).to_have_css("opacity", "0.32")
    expect(page.locator("body")).to_have_css("background-color", "rgba(0, 0, 0, 0)")
    if not small:
        first_image = wallpaper.get_attribute("src")
        assert first_image and wallpaper.evaluate("node => node.naturalWidth > 0")
        page.reload()
        expect(wallpaper).to_have_css("opacity", "0.32")
        assert wallpaper.get_attribute("src") != first_image
        for family, sample in [("Inter", "123"), ("Noto Sans SC", "进度")]:
            assert page.evaluate('''async ([family, sample]) => {
                const fonts = await document.fonts.load(`16px "${family}"`, sample);
                return fonts.length > 0 && fonts.every(font => font.status === "loaded");
            }''', [family, sample])
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    current = wallpaper.get_attribute("src")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    button("查看示例").click()
    card = page.locator("main .grid-slot article").first
    if small:
        expect(page.locator("main .compact-grid")).to_have_attribute("data-columns", "4")
        assert page.locator("main .grid-slot").evaluate_all("""cards => cards.every(card => {
            const rect = card.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth;
        })""")
    else:
        card.hover()
    expect(card.locator(".card-config")).to_have_css("opacity", "1")
    card.locator(".card-config").click()
    expect(page.locator("dialog[open]")).to_have_attribute("data-phase", "open")
    page.keyboard.press("Escape")
    expect(page.locator("dialog[open]")).to_have_count(0)

    if small:
        button("打开文件夹").click()
        expect(button("关闭文件夹")).to_be_focused()
        button("编辑文件夹").focus()
        page.keyboard.press("Tab")
        expect(page.locator("aside a.brand")).to_be_focused()
        page.keyboard.press("Shift+Tab")
        expect(button("编辑文件夹")).to_be_focused()
        page.keyboard.press("Escape")
        expect(button("打开文件夹")).to_be_focused()
        button("打开文件夹").click()
        page.set_viewport_size({"width": 1024, "height": 760})
        expect(page.locator("main[inert], .sidebar.is-open")).to_have_count(0)
        page.set_viewport_size({"width": width, "height": 760})

    button("设置").click()
    expect(button("返回工作区")).to_be_focused()
    credits = page.get_by_role("link", name="壁纸与字体署名 ↗")
    expect(credits).to_have_attribute("href", "/xigua-art/credits.html")
    expect(credits).to_have_attribute("target", "_blank")
    expect(credits).to_have_attribute("rel", "noreferrer")
    button("深色").click()
    expect(wallpaper).to_have_css("opacity", "0.24")
    button("跟随系统").click()
    expect(wallpaper).to_have_css("opacity", "0.32")
    if reduced:
        expect(page.locator("[data-view-snapshot]")).to_have_count(0)
    button("管理组件").click()
    expect(button("返回设置")).to_be_focused()
    expect(page.locator("main .library-item")).to_have_count(1)
    expect(page.locator("main .library-item")).to_contain_text("文件传输示例")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button("返回设置").click()
    expect(button("管理组件")).to_be_focused()
    page.keyboard.press("Escape")
    expect(button("设置")).to_be_focused()

    # The same destination from Add has a different parent. Its source unmounts
    # while the closing dialog may still have a queued ResizeObserver callback.
    button("添加").click()
    button("已安装").click()
    button("返回工作区").click()
    expect(button("添加")).to_be_focused()
    expect(page.locator("[data-view-snapshot]")).to_have_count(0)
    page.keyboard.press("Control+k")
    search = page.get_by_role("combobox")
    search.fill("NAS")
    search.press("Enter")
    expect(page.locator("main .is-search-target article")).to_be_focused()
    assert wallpaper.get_attribute("src") == current
    assert not failures, failures
    page.close()


def check_fallback(browser):
    page = browser.new_page(service_workers="block")
    failures = []
    page.on("pageerror", lambda error: failures.append(error.stack))
    page.route("**/*", serve)
    page.route("**/*.webp", lambda route: route.fulfill(status=404, body=""))
    page.goto(ORIGIN)
    page.wait_for_function("""() => performance.getEntriesByType("resource")
        .filter(entry => entry.name.endsWith(".webp")).length === 3""")
    expect(page.locator(".xigua-wallpaper")).to_have_count(0)
    assert page.evaluate("getComputedStyle(document.documentElement).backgroundImage.includes('gradient')")
    page.get_by_role("button", name="查看示例").click()
    expect(page.locator(".grid-slot").first).to_be_visible()
    assert not failures, failures
    page.close()


def check_credits(browser):
    page = browser.new_page(service_workers="block")
    page.route("**/*", serve)
    page.goto(ORIGIN + "/xigua-art/credits.html")
    items = json.loads((DIST / "xigua-art/catalogue.json").read_text(encoding="utf-8"))["items"]
    expect(page.locator("article")).to_have_count(len(items))
    for item in items:
        credit = page.locator("article#" + item["key"])
        expect(credit).to_contain_text(item["author"])
        expect(credit.get_by_role("link", name=item["title"])).to_have_attribute("href", item["work"])
        expect(credit.get_by_role("link", name=item["license"])).to_have_attribute("href", item["licenseUrl"])
    page.evaluate("Promise.all(Array.from(document.images, image => image.decode()))")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.getenv("PLAYWRIGHT_CHANNEL"))
        check(browser, 1280)
        check(browser, 320)
        check(browser, 390, reduced=True)
        check_fallback(browser)
        check_credits(browser)
        browser.close()
