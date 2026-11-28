<p align="center">
  <img src="public/icon.svg" alt="Progress 图标" width="80">
</p>

<h1 align="center">Progress</h1>

<p align="center">把手动目标、倒计时和实时数据放在同一块面板。</p>

<p align="center">
  <a href="https://progress-dyxiguajun.pages.dev/">在线试用</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/images/workspace.webp" alt="Progress 示例工作区，包含学期进度、文件传输、配额圆环和倒计时" width="780">
</p>

打开在线版后点「查看示例」，可以先看看卡片填好后的样子。自己建工作区时，可以从手动目标、倒计时或 HTTP 接口开始。卡片可以拖动、缩放和分组，手机和桌面各自保存布局。

## 接入自己的数据

工作区保存在设备上，可以通过导入和导出迁移。[PDM 文档](docs/PDM.md)有接入 JSON 接口的例子。启用[可选的 Chrome 扩展](docs/Chrome_Background.md)后，只要 Chrome 还在运行，就能继续轮询已授权的数据源。

用 `pnpm desktop` 可同时启动面板和本地代理。Codex 配额卡片需要该代理，以及已经登录的本机 Codex。静态托管的在线版提供 Web 界面。

## 本地运行

克隆仓库后，在根目录使用 Node.js 22.12 或更新版本和 pnpm 9 或更新版本。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 Vite 打印的地址。用 `pnpm test` 运行测试，或用 `pnpm build` 生成 `dist/`。本地代理、扩展打包和部署方式见[中文开发指南](docs/DEVELOPMENT.zh-CN.md)。

这是仍在开发中的 Web 版，手机上也可以通过浏览器使用。项目自有代码采用 [MIT](LICENSE)，依赖许可见[第三方声明](THIRD_PARTY_NOTICES.md)。

## 自托管

可在 NAS 或 Linux 服务器用 Docker Compose 部署 Web 和 API，也可单独运行 API。参见[自托管与 API 指南](docs/SELF_HOSTING.md)。
