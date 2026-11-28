# Progress 自托管

同一仓库维护 Web 客户端和服务端。Cloudflare Pages 继续部署静态 Web。自托管可将 Web 与 API 同源部署，也可通过 `PROGRESS_API_ONLY=1` 只运行 API，供桌面、移动及 CLI 客户端接入。当前服务端面向一个所有者和一个工作区备份槽。Web 保持本地编辑，在 **设置 → 服务器备份** 手动保存或恢复。

## Docker Compose

在源码根目录运行以下命令。若已有 `.env`，将生成的值写入现有文件，保留其他配置。

```sh
(umask 077; set -C; printf 'PROGRESS_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env)
docker compose up --build -d
docker compose ps
```

打开 `http://127.0.0.1:8787/`，在设置页输入生成的令牌。NAS 与服务器默认只绑定主机回环地址。远程访问可用 SSH 隧道，或在该地址前部署 HTTPS 反向代理，再通过 Tailscale ACL 或防火墙限制访问。代理应将 Web 和 API 转给同一实例，并保留 `Authorization`、`If-Match`、`ETag`。避免在代理日志里记录请求头和工作区内容。

更新前备份名为 `progress-data` 的 Docker 数据卷。数据文件为 `workspace.json`，部署一个进程并独占数据目录。NAS 可用本机数据卷或本机文件系统的专用目录，挂载到 `/data` 时容器用户 UID 65532 需有写权限。用 `docker compose down` 停止服务，删除卷会删除备份槽。

## Node.js

使用 Node.js 24 或更新版本，在源码根目录：

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm server:build
PROGRESS_TOKEN_FILE=/path/to/private/progress-token pnpm server
```

令牌文件只含 64 位小写十六进制字符（`openssl rand -hex 32`）。也可使用 `PROGRESS_TOKEN`。可用 `HOST`、`PORT`、`PROGRESS_DATA_DIR` 改变绑定和数据目录。默认数据目录为 `.progress-server/`。发布前执行 `pnpm test` 和 `pnpm server:test`。

## 客户端 API v1

| 方法 | 路径 | 成功结果 |
| --- | --- | --- |
| GET | `/api/v1/health` | `200`，返回 `{"service":"progress","api":1}` |
| GET | `/api/v1/workspace` | `200`，返回工作区 JSON 或 `null` 及 `ETag` |
| HEAD | `/api/v1/workspace` | `200`，只返回版本与响应头 |
| PUT | `/api/v1/workspace` | `204`，返回保存后的 `ETag` |

工作区请求使用 `Authorization: Bearer <token>`。写入时使用 `Content-Type: application/json` 和 `If-Match: <ETag>`（保留引号）。空槽返回 `"empty"`。上限 2 MiB。服务端沿用 `progress/workspace/v1` 验证与可移植转换。写入冲突返回 `412`，客户端先重新读取并确认后再提交。在 Web 端从备份恢复会进入现有的导入确认流程。

设备凭据、Codex 账户选择和网络采集授权沿用本地导入导出规则。API 不发起网络采集或执行组件代码。主动采集仍由原有客户端或扩展处理。浏览器端使用部署实例的同源地址。Compose 部署可在 `.env` 增加 `PROGRESS_API_ONLY=1` 关闭 Web 页面。其他客户端使用 TLS 保护令牌，将令牌存在平台的凭据存储中。

## 安全部署边界

服务监听回环地址，使用独立随机令牌，API 禁止缓存，写入需带当前版本。运行镜像使用 Distroless Node.js。容器用无特权账户、只读根文件系统和独立可写数据卷。运行镜像不含 Vite 开发服务、桌面 Agent 或配对监听器入口。Web 的 Schema 校验库在运行时生成验证函数，因此 Web CSP 当前允许 `unsafe-eval`。

备份 JSON 以明文保存，管理员应保护数据目录、备份和部署环境。可移植检查覆盖已知配置凭据字段及常见敏感 URL 参数，用户仍需避免把私密数据写入卡片、组件定义和源地址。每个令牌可以读取并替换整个备份。这个版本没有多人权限、自动同步或后台作业调度。

## 个人 NAS 上的 Codex 配额

在个人自托管实例上，可以额外构建包含官方 Codex CLI 的镜像。该镜像支持 Linux amd64 和 arm64。启用命令：

```sh
docker compose -f compose.yaml -f compose.codex.yaml up --build -d
```

用 HTTPS 打开 Progress，进入 **设置 → 连接 Codex**。使用实例访问令牌或下文配置的 Tailscale 身份，然后点 **登录 ChatGPT** 并在 OpenAI 官方页面输入一次性设备码。账号或所在工作区须允许设备码登录。令牌模式在网页刷新后需重新输入访问令牌；Tailscale 身份模式可自动识别。关闭授权对话框后可以继续原设备授权，此过程和服务器采集均独立于网页会话。

Codex 自行管理登录凭据并写入专用的 `progress-codex-auth` 卷。工作区备份和导出不包含该卷。连接后立即读取配额，以后每五分钟采集一次。临时故障保留进程内最后一次有效样本并标为过期。账号注销或变化时清除后台样本，已有卡片的账号绑定仍须重新确认。容器重启后用保留的 Codex 授权重新采样。

供非 Web 客户端使用的路径为 `GET /api/v1/codex/status`、`GET /api/v1/codex/usage`、`POST /api/v1/codex/login`、`POST /api/v1/codex/login/cancel`、`POST /api/v1/codex/logout`。这些路径沿用 Progress 实例令牌。登录响应包含官方地址和一次性设备码。配额读取返回脱敏账号、窗口和采样时间，临时故障有缓存时会附带 `stale: true`。此集成仅调用账户与配额 RPC，面向个人自托管。 [OpenAI Codex App Server](https://learn.chatgpt.com/docs/app-server#authentication)

### 使用 Tailscale 身份打开 Codex

只有当 HTTP 入口由 Tailscale Serve 独占且容器端口仅绑定回环地址时，才启用此选项。本机进程和容器网络必须可信，任何能绕开代理直达应用的客户端都可能伪造代理头。

在部署端的 `.env` 设置 `PROGRESS_CODEX_TAILNET_OWNER` 为允许的单个 Tailscale 登录名，再设置 `PROGRESS_CODEX_TAILNET_ORIGIN` 为准确的 Serve HTTPS 地址，包括非默认端口。重建服务后，匹配该登录名且走指定 HTTPS 地址的客户端可以直接访问 Codex。其他用户或不提供用户标识的设备仍可用 Progress 访问令牌。工作区备份继续使用原有令牌。 [Tailscale Serve 身份标头](https://tailscale.com/docs/features/tailscale-serve#identity-headers)
