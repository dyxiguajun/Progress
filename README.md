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

Open the demo and choose **查看示例** to see a workspace filled with sample cards. Start your own with a manual goal, a countdown, or a value from an HTTP endpoint. You can resize and group cards and use different layouts on your phone and desktop.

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

This checkout is the early-development Web edition. It can be used on mobile in a browser. Original code is under [MIT](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies.

## Self-hosting

Deploy the Web client and API together on a NAS or Linux server with Docker Compose, or run the API on its own. See the [self-hosting and API guide](docs/SELF_HOSTING.md).
