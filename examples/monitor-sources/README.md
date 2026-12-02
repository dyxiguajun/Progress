# Progress 数据源原型

原型以同源 HTTP 向现有的「URL 进度」组件提供 PDM。服务仅监听本机回环。首页与生产工作区各自保留原有数据。

## 运行示例

在仓库根目录运行：

```sh
pnpm exec vite build --outDir .tools/source-prototype/dist
python3 examples/monitor-sources/bridge.py --demo --web-root .tools/source-prototype/dist
```

打开 http://127.0.0.1:5201/，在「预设组件 → URL 进度」添加以下地址。输入地址后勾选「允许此连接访问网络」，继续预览并添加。Cloudflare 可同时选用量和预算剩余。

| 地址 | 示例内容 |
| --- | --- |
| `http://127.0.0.1:5201/sources/domain` | 域名续费倒计时 |
| `http://127.0.0.1:5201/sources/cloudflare` | 本月流量和自定预算剩余 |
| `http://127.0.0.1:5201/sources/rice-cooker` | 烹饪倒计时，结束后切换为保温 |
| `http://127.0.0.1:5201/sources/nas` | NAS 可访问状态 |

示例内容全部标为「示例」。运行真实配置时，采集失败会返回 503，Progress 保留最后一次有效样本并提供重试。

## 接入真实来源

把 [配置示例](config.example.json) 拷贝到本机的 `.tools/`，只保留要使用的配置段。传给 `--config` 的文件可由用户在专用本机目录管理，当前进程启动时读取一次。

- **域名**使用注册商后台核实过的到期日期，填入带 UTC 偏移的 ISO 8601 日期时间。续费后更新配置。DigitalPlat 的家庭域名使用自身的注册记录。当前适配器读取确认过的日期，自动读取 DigitalPlat API 仍待基于真实只读凭据核验后接入。 [DigitalPlat 续费说明](https://github.com/DigitalPlatDev/FreeDomain/blob/main/documents/tutorial/platform/1.4-status-and-renewal.md)
- **Cloudflare**复用 lablabs exporter 的 `cloudflare_account_http_data_transfer_month_to_date_bytes`，按 `account` 标签匹配单一账号。由 exporter 管理 Cloudflare 的只读令牌，开启它的 `ENABLE_ACCOUNT_USAGE_METRICS=true`，确认目标版本已暴露该指标。可配置个人 `budget_bytes` 来显示自定预算剩余。 [lablabs Cloudflare exporter](https://github.com/lablabs/cloudflare-exporter#account-http-data-transfer-usage-metrics) · [Prometheus Python 解析器](https://prometheus.github.io/client_python/parser/)
- **饭煲**复用 python-miio 的 `MultiCooker.status()`，面向 `chunmi.cooker.eh1`。通过本机环境变量 `PROGRESS_RICE_COOKER_TOKEN` 提供设备令牌。运行时只读取设备状态和烹饪剩余秒数。 [python-miio 的该型号支持](https://github.com/rytilahti/python-miio/pull/1018)
- **NAS**复用 Gatus 已有的状态 API。指定私有访问的 API 地址，以及要读取的探测组和名称。返回 PDM 只包含状态和检查时间。管理员的 NAS 入口地址通过管理员配置提供，访客主页无须链接这个地址。 [Gatus API](https://github.com/TwiN/gatus#api)

示例和域名只用 Python 3.11+ 标准库。使用 Cloudflare 或饭煲时，可在独立环境安装对应的上游依赖。饭煲型号支持已合并到 python-miio 主分支，PyPI 的稳定版 0.5.12 和 0.6.0.dev0 预发行包早于该支持。以下 Git 提交包含相应代码。

```sh
python3 -m venv .tools/source-prototype/venv
.tools/source-prototype/venv/bin/pip install 'prometheus-client==0.23.1' \
  'python-miio @ git+https://github.com/rytilahti/python-miio.git@9a00e0888ef85f8d8d84888cabd9e46d1b0a18df'
.tools/source-prototype/venv/bin/python examples/monitor-sources/bridge.py \
  --config .tools/progress-sources.json --web-root .tools/source-prototype/dist
```

在本机浏览器访问上述监控地址。在未来部署到 NAS 之前，可先验证现有的私有 HTTPS 入口和账号访问范围。真实采集 URL 及凭据保留在本机或 NAS 的私有配置。
