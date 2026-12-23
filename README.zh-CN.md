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

<p align="center"><sub>截图插画: <a href="https://krita.org/en/about/mascot/">Kiki with a Parasol</a> · Tyson Tan · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> （裁切及调色，截图按相同许可分享）。</sub></p>

## 关于 Progress

打开在线版后点「查看示例」，可以先看看卡片填好后的样子。自己建工作区时，可以从手动目标、倒计时或 HTTP 接口开始。卡片可以拖动、缩放和分组，手机和桌面各自保存布局。

这是仍在开发中的 Web 版，手机上也可以通过浏览器使用。

## 使用面板

- 按 `Ctrl+K` 或 `⌘K` 跨文件夹搜索，选中结果即可定位卡片。
- 从「设置 → 管理组件」或「添加 → 已安装」打开单列组件列表。点返回按钮或按 `Esc`，即可回到原来的入口。
- 在「设置」中选择浅色、深色或跟随系统。刷新页面会换一张内置插画，切换视图时保持不变。插画无法加载时，面板仍会显示渐变背景。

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

## 参与贡献

提交拉取请求前，请先阅读[贡献指南](CONTRIBUTING.md)和[测试指南](docs/TESTING.md)。可选的浏览器测试使用示例卡片，无需连接真实服务。

## 许可与致谢

项目自有代码采用 [MIT + NO CLAUDE (MITNC-1.0)](LICENSE)。David Revoy 和 Tyson Tan 的插画，以及内置的 Inter、Noto Sans SC 字体均保留各自的许可。来源和许可条款见应用内「设置 → 壁纸与字体署名」或[第三方声明](THIRD_PARTY_NOTICES.md)。
