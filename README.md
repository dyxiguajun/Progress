<p align="center">
  <img src="public/icon.svg" alt="Progress icon" width="80">
</p>

<h1 align="center">Progress</h1>

<p align="center">Put goals, countdowns, and live metrics on the same dashboard.</p>

<p align="center">
  <a href="https://progress-dyxiguajun.pages.dev/">Try online</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/images/workspace.webp" alt="Progress example workspace with a semester tracker, a file transfer, a quota ring, and a countdown" width="780">
</p>

<p align="center"><sub>Screenshot artwork: <a href="https://krita.org/en/about/mascot/">Kiki with a Parasol</a> · Tyson Tan · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> (cropped and tinted; screenshot shared under the same license).</sub></p>

## About Progress

Open the demo and choose **查看示例** to see a workspace filled with sample cards. Start your own with a manual goal, a countdown, or a value from an HTTP endpoint. You can resize and group cards and use different layouts on your phone and desktop.

This checkout is the early-development Web edition. It can be used on mobile in a browser.

## Using the dashboard

- Press `Ctrl+K` or `⌘K` to find a card across folders. Select a result to focus the card.
- Open **设置 → 管理组件** or **添加 → 已安装** to see installed components in one column. The back button or `Esc` returns to the place you opened it from.
- Choose light, dark, or system appearance in **设置**. A reload picks another bundled illustration; switching views keeps the same one. If the artwork cannot load, the dashboard keeps its gradient background.

## Use your own data

Workspace data lives on your device. Use import and export to move it between installations. The [PDM guide](docs/PDM.md) shows how to connect a JSON endpoint. The optional [Chrome extension](docs/Chrome_Background.md) can keep polling an approved source while Chrome is running.

Use `pnpm desktop` to start the local agent with the dashboard. The Codex quota card needs that agent and a signed-in Codex installation. The hosted demo serves the web interface.

## Run locally

From a checkout, use Node.js 22.12 or newer and pnpm 9 or newer.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the address printed by Vite. Run `pnpm test` for the test suite or `pnpm build` to create `dist/`. See the [developer guide](docs/DEVELOPMENT.md) for local agents, extension builds, and host configuration.

## Contributing

Read the [contribution guide](CONTRIBUTING.md) and [testing guide](docs/TESTING.md) before opening a pull request. The optional browser checks use sample cards and run without a live service.

## License and credits

Original code is licensed under [MIT + NO CLAUDE (MITNC-1.0)](LICENSE). The illustrations by David Revoy and Tyson Tan and the bundled Inter and Noto Sans SC fonts have their own licenses. See **设置 → 壁纸与字体署名** in the app or the [third-party notices](THIRD_PARTY_NOTICES.md) for sources and terms.
