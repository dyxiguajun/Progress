# Progress Android 原生预览

Kotlin / Jetpack Compose 工程。默认使用 [suqi8/COUI 2.0](https://github.com/suqi8/coui) 的 ColorOS 17 风格组件，支持切换到 AndroidX Material 3。界面风格和明暗模式按设备记忆。

## 构建

安装 JDK 21、Android SDK Platform 37.0 和 Build Tools 37.0.0。可在 Android Studio 打开本目录，或设置好 `JAVA_HOME` 和 `ANDROID_HOME` 后运行：

```sh
cd native-android
./gradlew :app:assembleDebug
adb install --no-streaming -r app/build/outputs/apk/debug/app-debug.apk
```

Windows 使用 `gradlew.bat`。应用支持 Android 8.0（API 26）及以上，当前目标为 API 36。预览应用 ID 为 `dev.xigua.progress.nativepreview`，可与 Capacitor 客户端并存。两者可以通过工作区文件交换数据。

## 当前能力

- 工作区和组件库。查看文件夹和搜索卡片。新增、编辑、删除手动进度、手动配额、倒计时和时间进度。查看已导入的静态数据组件。
- 使用系统文件选择器导入 JSON `.progress` 或 Web 导出的 `.progresspack`，导出为 JSON `.progress`。恢复确认后替换本机工作区。数据采用 `progress/workspace/v1`，并保留原有布局和暂未渲染的卡片字段。
- 使用现有 [Progress API v1](../docs/SELF_HOSTING.md#客户端-api-v1) 测试 HTTPS 地址、保存和恢复单一服务器备份。覆盖备份前读取版本，使用 `If-Match` 防止覆盖其他客户端的新备份。地址按设备保存，访问令牌只在备份页内存中保留。

接下来需要补齐原生 URL 数据源、Codex 连接与配额、组件安装、拖拽和卡片组合、布局和外观细项，以及 Web 导入时的合并选项。目前恢复以整份工作区为单位。Web 的 Chrome 后台采集需要单独设计 Android 对应流程。

## 回归测试

使用专用 Android 模拟器，执行 `./gradlew :app:lintDebug :app:connectedDebugAndroidTest`。设备测试覆盖两种风格的搜索回归、表单取消和提交、日期范围校验、加号按钮拖出取消、共享实例和导入保真。连有多个设备时，用 `ANDROID_SERIAL` 指定测试模拟器。
