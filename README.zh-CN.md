<p align="center">
  <img src="public/icon.svg" alt="Progress 图标" width="80">
</p>

<h1 align="center">Progress</h1>

<p align="center">把手动目标、倒计时和实时数据放在同一块面板。</p>

<p align="center">
  <a href="src/App.tsx"><img src="https://img.shields.io/badge/React-164A63?style=flat&amp;logo=react&amp;logoColor=white" alt="React"></a>
  <a href="src/core/model.ts"><img src="https://img.shields.io/badge/TypeScript-245D9C?style=flat&amp;logo=typescript&amp;logoColor=white" alt="TypeScript"></a>
  <a href="vite.config.ts"><img src="https://img.shields.io/badge/Vite-5E49B4?style=flat&amp;logo=vite&amp;logoColor=white" alt="Vite"></a>
  <a href="capacitor.config.ts"><img src="https://img.shields.io/badge/Capacitor-1B669E?style=flat&amp;logo=capacitor&amp;logoColor=white" alt="Capacitor"></a>
</p>

<p align="center">
  <a href="https://progress-dyxiguajun.pages.dev/">在线试用</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="README.md">English</a> ·
  <a href="#技术栈与源码">技术栈与源码</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspace-dark.webp">
    <img src="docs/images/workspace.webp" alt="六张示例卡片：学期进度、文件传输、配额、假期倒计时、NAS 存储空间和阅读计划" width="800">
  </picture>
</p>

<p align="center"><sub>内置示例，非实时数据 · <a href="docs/images/workspace.webp">浅色</a> / <a href="docs/images/workspace-dark.webp">深色</a></sub></p>

<details>
<summary>截图壁纸与许可</summary>

- **浅色**：[Kiki with a Parasol](https://krita.org/en/about/mascot/)，作者 Tyson Tan。插画及此张截图均按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 分享。
- **深色**：[Full Moon](https://commons.wikimedia.org/wiki/File:Pepper%26Carrot_full_moon.jpg)，作者 David Revoy，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。

两幅插画均经裁切和调色。

</details>

## 关于 Progress

打开在线版后点「查看示例」，可以先看看卡片填好后的样子。自己建工作区时，可以从手动目标、倒计时或 HTTP 接口开始。卡片可以拖动、缩放和分组，手机和桌面各自保存布局。

仓库提供 Web 版，手机上也可以通过浏览器使用。[Chrome 扩展发布页](https://github.com/dyxiguajun/Progress/releases/tag/chrome-v0.6.5)提供的是可选的后台采集扩展，不是面板安装包。

## 使用面板

- 按 `Ctrl+K` 或 `⌘K` 跨文件夹搜索，选中结果即可定位卡片。
- 从「设置 → 管理组件」或「添加 → 已安装」打开单列组件列表。点返回按钮或按 `Esc`，即可回到原来的入口。
- 在「设置」中选择浅色、深色或跟随系统。刷新页面会换一张内置插画，切换视图时保持不变。插画无法加载时，面板仍会显示渐变背景。

## 接入自己的数据

浏览器为不同站点和端口分别保存工作区。可在「设置 → 数据迁移」中导出和导入卡片。已保存的连接凭据和网络授权不会随文件迁移，导入后需要重新授权。向他人分享前，请先检查接口地址是否包含私人信息。

[PDM 文档](docs/PDM.md)有接入 JSON 接口的例子。要在关闭面板后继续轮询，请安装 [Progress Background](docs/Chrome_Background.md)，授权数据源主机，在卡片配置中打开「关闭网页后继续采集」并保存。Chrome 120 或更高版本需要保持运行。

扩展默认只连接 `https://progress-dyxiguajun.pages.dev` 和通过 HTTP 访问的 `localhost`、`127.0.0.1`。面板若部署在其他域名，需要同时修改[内容脚本匹配规则](extension/manifest.json)和 [`approvedOwner`](extension/collector.ts)，再重新构建扩展。

## 本地运行

克隆仓库后，在根目录使用 Node.js 22.12 或更新版本和 pnpm 9 或更新版本。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 Vite 打印的地址（默认 `http://127.0.0.1:5173`）。也可改用 `pnpm desktop`，构建后自动在浏览器打开面板，默认端口为 `5180`。两种模式都提供 Codex 和设备配对所需的本地代理；在线版和 `pnpm preview` 不提供。读取本机 Codex 配额需先登录 Codex，再到 Progress 中确认账户。

用 `pnpm test` 运行测试，或用 `pnpm build` 生成 `dist/`。本地代理、扩展打包和部署方式见[中文开发指南](docs/DEVELOPMENT.zh-CN.md)。

本分支的 Windows 测试可能在直接启动 `.mjs` 测试脚本或检查 POSIX 权限位时失败。[独立的 Windows 测试修复](https://github.com/dyxiguajun/Progress/commit/d20f4d54feb77de73181d1002b22abce91ff6260)改用 Node 启动脚本，并检查临时文件的访问控制列表。

## 技术栈与源码

| 功能 | 实现 |
| --- | --- |
| 面板 | [React](src/App.tsx) 渲染面板。[TypeScript 数据模型](src/core/model.ts) 定义卡片与工作区。 |
| 本地数据 | [存储模块](src/core/storage.ts) 保存工作区。[打包模块](src/core/packages.ts) 处理导入与导出。 |
| 构建目标 | [Vite](vite.config.ts) 构建网页版。仓库提供 [Capacitor 配置](capacitor.config.ts)和平台适配代码，未包含 `android/` 工程。`android:sync` 和 `android:open` 需要另行准备该工程。 |

## 参与贡献

提交拉取请求前，请先阅读[贡献指南](CONTRIBUTING.md)和[测试指南](docs/TESTING.md)。可选的浏览器测试使用示例卡片，无需连接真实服务。

## 许可与致谢

项目自有代码采用 [MIT + NO CLAUDE (MITNC-1.0)](LICENSE)。David Revoy 和 Tyson Tan 的插画，以及内置的 Inter、Noto Sans SC 字体均保留各自的许可。来源和许可条款见应用内「设置 → 壁纸与字体署名」或[第三方声明](THIRD_PARTY_NOTICES.md)。
