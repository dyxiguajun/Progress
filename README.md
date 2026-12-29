<p align="center">
  <img src="public/icon.svg" alt="Progress icon" width="80">
</p>

<h1 align="center">Progress</h1>

<p align="center">Put goals, countdowns, and live metrics on the same dashboard.</p>

<p align="center">
  <a href="src/App.tsx"><img src="https://img.shields.io/badge/React-164A63?style=flat&amp;logo=react&amp;logoColor=white" alt="React"></a>
  <a href="src/core/model.ts"><img src="https://img.shields.io/badge/TypeScript-245D9C?style=flat&amp;logo=typescript&amp;logoColor=white" alt="TypeScript"></a>
  <a href="vite.config.ts"><img src="https://img.shields.io/badge/Vite-5E49B4?style=flat&amp;logo=vite&amp;logoColor=white" alt="Vite"></a>
  <a href="capacitor.config.ts"><img src="https://img.shields.io/badge/Capacitor-1B669E?style=flat&amp;logo=capacitor&amp;logoColor=white" alt="Capacitor"></a>
</p>

<p align="center">
  <a href="https://progress-dyxiguajun.pages.dev/">Try online</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#built-with">Built with</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspace-dark.webp">
    <img src="docs/images/workspace.webp" alt="Six sample cards: semester progress, file transfer, quota, holiday countdown, NAS storage and a reading goal" width="800">
  </picture>
</p>

<p align="center"><sub>Built-in examples, not live data · <a href="docs/images/workspace.webp">Light</a> / <a href="docs/images/workspace-dark.webp">Dark</a></sub></p>

<details>
<summary>Wallpaper credits</summary>

- **Light:** [Kiki with a Parasol](https://krita.org/en/about/mascot/) by Tyson Tan. The artwork and this screenshot are shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Dark:** [Full Moon](https://commons.wikimedia.org/wiki/File:Pepper%26Carrot_full_moon.jpg) by David Revoy, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Both illustrations are cropped and tinted for the dashboard.

</details>

## About Progress

Open the demo and choose **查看示例** to see a workspace filled with sample cards. Start your own with a manual goal, a countdown, or a value from an HTTP endpoint. You can resize and group cards and use different layouts on your phone and desktop.

This repository contains the Web edition, which also runs in a mobile browser. The [Chrome extension release](https://github.com/dyxiguajun/Progress/releases/tag/chrome-v0.6.5) is an optional add-on, not an installer for the dashboard.

## Using the dashboard

- Press `Ctrl+K` or `⌘K` to find a card across folders. Select a result to focus the card.
- Open **设置 → 管理组件** or **添加 → 已安装** to see installed components in one column. The back button or `Esc` returns to the place you opened it from.
- Choose light, dark, or system appearance in **设置**. A reload picks another bundled illustration; switching views keeps the same one. If the artwork cannot load, the dashboard keeps its gradient background.

## Use your own data

Your browser stores a separate workspace for each site and port. Use **设置 → 数据迁移** to export and import your cards. Saved connection credentials and network permissions stay on the original device. Reauthorize connections after importing, and check endpoint URLs before sharing an export.

The [PDM guide](docs/PDM.md) shows how to connect a JSON endpoint. For polling while the dashboard is closed, install [Progress Background](docs/Chrome_Background.md), grant access to the source host, enable background collection on the card and save it. Keep Chrome 120 or newer running.

The extension connects to `https://progress-dyxiguajun.pages.dev` and HTTP pages on `localhost` or `127.0.0.1`. For a self-hosted dashboard on another origin, update both the [content script matches](extension/manifest.json) and [`approvedOwner`](extension/collector.ts), then rebuild the extension.

## Run locally

From a checkout, use Node.js 22.12 or newer and pnpm 9 or newer.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the address printed by Vite (default `http://127.0.0.1:5173`). Alternatively, `pnpm desktop` builds the dashboard and opens it in your browser on port `5180` by default. Both modes include the local agent for Codex and device pairing. The hosted demo and `pnpm preview` do not. To read local Codex usage, sign in to Codex on this computer and confirm the account in Progress.

Run `pnpm test` for the test suite or `pnpm build` to create `dist/`. See the [developer guide](docs/DEVELOPMENT.md) for local agents, extension builds, and host configuration.

On Windows, the test suite in this checkout can fail when it launches a `.mjs` fixture directly or checks POSIX file modes. The [Windows test fix](https://github.com/dyxiguajun/Progress/commit/d20f4d54feb77de73181d1002b22abce91ff6260) runs the fixture with Node and checks the temporary file’s access control list.

## Built with

| Feature | Implementation |
| --- | --- |
| Dashboard | [React](src/App.tsx) renders the dashboard. The [TypeScript model](src/core/model.ts) defines cards and workspaces. |
| Local data | [Storage](src/core/storage.ts) persists the workspace. [Package tools](src/core/packages.ts) handle portable imports and exports. |
| Build targets | [Vite](vite.config.ts) builds the web app. This checkout includes [Capacitor configuration](capacitor.config.ts) but no `android/` project. The `android:sync` and `android:open` scripts require that separate project. |

## Contributing

Read the [contribution guide](CONTRIBUTING.md) and [testing guide](docs/TESTING.md) before opening a pull request. The optional browser checks use sample cards and run without a live service.

## License and credits

Original code is licensed under [MIT + NO CLAUDE (MITNC-1.0)](LICENSE). The illustrations by David Revoy and Tyson Tan and the bundled Inter and Noto Sans SC fonts have their own licenses. See **设置 → 壁纸与字体署名** in the app or the [third-party notices](THIRD_PARTY_NOTICES.md) for sources and terms.
