# Progress 自托管

同一仓库维护 Web 客户端和服务端。Cloudflare Pages 继续部署静态 Web。自托管可将 Web 与 API 同源部署，也可通过 `PROGRESS_API_ONLY=1` 只运行 API，供桌面、移动及 CLI 客户端接入。当前服务端面向一个所有者和一个工作区备份槽。Web 保持本地编辑，在 **设置 → 服务器备份** 手动保存或恢复。

## Docker Compose

在源码根目录运行以下命令。若已有 `.env`，将生成的值写入现有文件，保留其他配置。

```sh
(umask 077; set -C; printf 'PROGRESS_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env)
docker compose up --build -d
docker compose ps
```

打开 `http://127.0.0.1:8787/`，在设置页输入生成的令牌。NAS 与服务器默认只绑定主机回环地址。可用 `PROGRESS_PORT` 修改 Compose 的主机端口。远程访问可用 SSH 隧道，或在该地址前部署 HTTPS 反向代理，再通过 Tailscale ACL 或防火墙限制访问。代理应将 Web 和 API 转给同一实例，并保留 `Authorization`、`If-Match`、`ETag`。避免在代理日志里记录请求头和工作区内容。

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

设备凭据、Codex 账户选择和网络采集授权沿用本地导入导出规则。工作区 API 只处理备份。原有 HTTP 数据源仍由客户端或扩展采集。浏览器端使用部署实例的同源地址。Compose 部署可在 `.env` 增加 `PROGRESS_API_ONLY=1` 关闭 Web 页面。其他客户端使用 TLS 保护令牌，将令牌存在平台的凭据存储中。

## 安全部署边界

服务监听回环地址，使用独立随机令牌，API 禁止缓存，写入需带当前版本。运行镜像使用固定摘要的官方 Node.js 24 Debian Bookworm slim。容器用无特权账户、只读根文件系统和独立可写数据卷。运行镜像不含 Vite 开发服务、桌面 Agent 或配对监听器入口。Web 的 Schema 校验库在运行时生成验证函数，因此 Web CSP 当前允许 `unsafe-eval`。

备份 JSON 以明文保存，管理员应保护数据目录、备份和部署环境。可移植检查覆盖已知配置凭据字段及常见敏感 URL 参数，用户仍需避免把私密数据写入卡片、组件定义和源地址。每个令牌可以读取并替换整个备份。工作区备份面向单个所有者，保存与恢复均由用户发起。

## 托管账号与注册

账号模式把单令牌备份换成多用户登录，每个账号的工作区保存在数据卷的 `accounts/workspaces/` 下。入口是 `compose.accounts.yaml`，必须配置准确的 HTTPS 源地址和首个管理员：

```sh
PROGRESS_ACCOUNTS_ORIGIN=https://progress.example.com \
PROGRESS_ADMIN_USERNAME=admin \
PROGRESS_ADMIN_HASH_PATH=/path/to/admin.hash \
docker compose -f compose.accounts.yaml up --build -d
```

管理员密码以 `盐:哈希` 文件提供，用 `node -e "const {scryptSync,randomBytes}=require('node:crypto');const s=randomBytes(16);console.log(s.toString('hex')+':'+scryptSync(process.argv[1],s,64).toString('hex'))" '你的密码'` 生成，文件只发给部署机。账号模式与 Codex、任务上报模式互斥，需要独立实例。

访客打开站点会看到示例工作区和登录入口。默认由管理员创建新账号。设置 `PROGRESS_PUBLIC_SIGNUP=1` 后，访客可通过自托管的 [ALTCHA](https://github.com/altcha-org/altcha) 验证，使用用户名或邮箱与密码注册普通账号。邮箱按地址格式校验，支持 `.edu` 等有效后缀，注册后可直接用同一邮箱登录。当前流程仅校验地址格式与人机验证，邮箱保留为未验证状态，无需邮件发件服务。已有账号继续使用原用户名、原密码或已登记邮箱。100 个名额按启用账号计算，停用普通账号会释放名额并保留工作区。

会话保存在 `__Host-` 前缀的 Secure Cookie 中，12 小时过期。工作区 API 返回 `X-Progress-Revision`，浏览器用其生成强 `If-Match`，避免 CDN 内容编码改写 ETag 后误报冲突。重新登录同一账号后可以恢复原浏览器标签页的草稿。若服务器版本已更新，可先导出草稿再手动导入。HTTP 卡片授权保留在当前浏览器，按账号、卡片所用实例和服务地址恢复。

账号模式同时提供[控制面板](LIFECYCLE.md)。升级和备份时保留数据卷中的 `lifecycle/`，其中保存每个账号的事项、处理历史和站内提醒。

### Google 与 GitHub 第三方登录

配置以下环境变量后，登录窗口会出现对应的第三方按钮，账号设置里可以把第三方账号绑定到已有用户：

| 环境变量 | 说明 |
| --- | --- |
| `PROGRESS_GOOGLE_CLIENT_ID` / `PROGRESS_GOOGLE_CLIENT_SECRET` | Google OAuth 客户端 |
| `PROGRESS_GITHUB_CLIENT_ID` / `PROGRESS_GITHUB_CLIENT_SECRET` | GitHub OAuth 客户端 |

回调地址分别是 `https://<域名>/api/v1/auth/oauth/google/callback` 和 `https://<域名>/api/v1/auth/oauth/github/callback`，注册 OAuth 应用时按此填写。已登录用户从账号设置主动绑定，后续才可以用对应的第三方账号登录。授权使用 PKCE S256 和绑定到浏览器的一次性状态，绑定完成前要求原会话继续有效。授权结果通过首页横幅反馈。

## 服务器任务进度

分析或批处理程序可主动上报 [PDM 指标](PDM.md)，即使所有客户端都关闭。Progress 在本机数据卷的 `tasks/snapshots.sqlite` 保存每个任务最新的一组指标。客户端可独立查询，采样与工作区备份分开。当前提供 API，任务的启动、计算和重试由上报程序负责。

在 Compose 的 `.env` 配置 `PROGRESS_TASKS_CONFIG`，指向服务器上的私有 JSON 文件。手动运行 Node 服务时设置 `PROGRESS_TASKS_CONFIG_FILE`。未配置时任务 API 关闭。JSON 结构如下。

```json
{
  "read_token": "<64 位小写十六进制令牌>",
  "tasks": [
    {
      "id": "file-index",
      "name": "文件索引",
      "write_token": "<另一枚 64 位小写十六进制令牌>",
      "stale_after": 45
    }
  ]
}
```

用 `openssl rand -hex 32` 分别生成每枚令牌。工作区令牌、只读令牌和每项任务的上报令牌必须各不相同。任务 ID 由 1–64 个小写字母、数字、连字符或下划线组成，首字符为字母或数字。每个实例最多配置 100 个任务。`stale_after` 以秒为单位，省略时为 45。容器 UID/GID 65532 必须能读配置文件。可将文件设为管理员所有、组 65532、权限 0440，并把父目录限制为管理员访问。修改配置后重启服务。

```sh
docker compose -f compose.yaml -f compose.tasks.yaml up --build -d
```

如需隔离预览，使用不同的 Compose 项目名和 `PROGRESS_PORT`，让预览实例获得自己的数据卷。远程上报及读取使用受控 HTTPS 入口。

| 方法 | 路径 | 令牌 | 成功结果 |
| --- | --- | --- | --- |
| GET | `/api/v1/tasks` | 只读 | `{"tasks":[{"id":"file-index","name":"文件索引"}]}` |
| GET | `/api/v1/tasks/file-index` | 只读 | `id`、`name`、`run_id`、`sequence`、`received_at` 和 `metrics` |
| GET | `/api/v1/tasks/file-index/report` | 该任务的上报令牌 | 当前 `run_id` 和 `sequence` |
| PUT | `/api/v1/tasks/file-index/report` | 该任务的上报令牌 | 数据提交后返回 `204` |

使用 `Authorization: Bearer <令牌>`。新任务在尚无报告时返回 `metrics: []`，运行 ID、序号和接收时间为 `null`。`GET /api/v1/health` 用 `tasks: true` 标识该能力。

启动一次新运行时，先从上报端点读取当前 `run_id`，再生成一个全新的小写 UUID。首包序号为 1，`previous_run_id` 传刚读到的运行 ID，首次运行传 `null`。请求使用 `application/json`，上限 128 KiB。

```json
{
  "run_id": "c4fd5915-b7d2-4fc3-9dc3-59db67d77db3",
  "previous_run_id": null,
  "sequence": 1,
  "metrics": [
    {
      "id": "processed",
      "name": "已索引文件",
      "kind": "range",
      "value": 12,
      "max": 40,
      "unit": "个",
      "meaning": "completed",
      "status": "running"
    }
  ]
}
```

此后的同一轮报告用相同 `run_id` 和更大的安全整数序号，省略 `previous_run_id`。每包提交完整指标数组，指标 ID 保持稳定。相同运行及序号的最新报告可原样重发。它返回 `204` 并保留原接收时间。过期序号、同序号不同数据，或另一运行已抢先提交时返回 `409`。遇到 `409` 先读取当前游标并由上报程序决定退出或恢复，以免旧任务覆盖新任务。格式无效返回 `422`。

服务端以实际收到报告的时间填补缺失的 `observed_at`，并为缺失的 `stale_after` 填入任务设置。读取与重试都不会刷新采样时间。上报程序应在完成时明确发送 `status: "completed"`，并按生产频率设置过期时间。存储只保留最新快照。需要跨设备保留历史时，可由上游任务保存自己的记录。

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
