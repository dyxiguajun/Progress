# 米家设备

在 Progress 打开「添加」→「米家设备」。已有 Home Assistant 时，选择「连接已有 Home Assistant」。平时用手机米家 App 时，选择「我只用米家 App」查看安装步骤，或导入设备数据快照。入口下方的「导入或使用数据地址」也可接入自行托管的数据源。

## 只有米家 App 时

1. 在家里的 NAS、电脑或专用设备安装 Home Assistant。飞牛等有 Docker 的 NAS 可以使用 Home Assistant Container，运行后用同一 Wi-Fi 下的手机浏览器访问 `http://NAS局域网IP:8123` 完成初始设置。[NAS Docker 安装](https://www.home-assistant.io/installation/linux/#install-home-assistant-container) · [其他设备安装](https://www.home-assistant.io/installation/)
2. 安装 Xiaomi Home 集成，在 Home Assistant 的「设置 → 设备与服务 → 添加集成」找到它，用手机米家 App 的同一个小米账号授权。选择账号对应的地区及要导入的家庭。授权前确认手机能打开集成配置页显示的回调地址。[小米官方中文教程](https://github.com/XiaoMi/ha_xiaomi_home/blob/main/doc/README_zh.md)
3. 回到 Progress 选择「连接已有 Home Assistant」。Progress Web 用浏览器可访问的 HTTPS 地址连接；内网 HTTPS 也可使用。浏览器中已经成功授权的连接会自动恢复。

## 登录后选设备和卡片

Progress 复用小米官方的 [Xiaomi Home Integration](https://github.com/XiaoMi/ha_xiaomi_home) 和 [Home Assistant JS WebSocket](https://github.com/home-assistant/home-assistant-js-websocket)。

1. 在 Home Assistant 安装 Xiaomi Home 集成。点 Progress 的「首次授权小米账号」，按提示在小米授权页登录，选择米家账号所属地区，导入设备并确认 Home Assistant 能读取所需状态。
2. 在支持图形化 HTTP 设置的 Home Assistant 版本中，打开「设置 → 系统 → 网络 → HTTP 服务器」，在「允许的 CORS 源」添加 Progress 的完整 Web 源地址。应用后，在确认期限内打开 Home Assistant 并确认保留配置。旧版本使用 `configuration.yaml` 的 `http.cors_allowed_origins`。远程连接使用 HTTPS，可信回环地址上的本地演示可以使用 HTTP。[Home Assistant 的 HTTP 配置](https://www.home-assistant.io/integrations/http/)
3. 返回 Progress，填入 Home Assistant 的根地址，点「登录并读取设备」并完成授权。中国大陆为默认地区。在「高级选项」可以切换地区或查看全部地区和未标注设备。地区筛选基于 Home Assistant 中的设备标记。连接会显示该 Home Assistant 实例已导入且当前可读取的 Xiaomi Home 设备。
4. 展开设备，选择推荐卡片或逐项选择需要的指标，并可填写卡片名称。添加后可以在卡片编辑器调整外观。之后可从「设置」→「连接」→「米家设备」管理连接。

```yaml
http:
  cors_allowed_origins:
    - http://127.0.0.1:5222
```

上例是旧版 Home Assistant 配合本机预览时的配置。远程使用时填入实际的 Progress HTTPS 源地址。

| 设备 | 可用指标 |
| --- | --- |
| 智能插座 | 根据型号及上报能力显示开关状态、实时功率（W）和用电量（kWh 等）。填写电价后可用所选用电量估算费用，统计周期沿用原传感器。 |
| 电饭煲 | 显示工作状态，设备同时上报可识别的剩余时长和读数时间时才可生成实时倒计时。 |

初代米家小饭煲 `chunmi.cooker.eh1` 的小米 MIoT 规格列出状态和温度，未列出剩余烹饪时间。Progress 已有的本地数据源适配器可尝试通过 python-miio 读取这个型号在旧协议里的剩余秒数，再从「使用自定义数据 URL」添加。这个途径需要局域网设备地址和设备令牌。[小米 MIoT 规格](https://miot-spec.org/miot-spec-v2/instance?type=urn%3Amiot-spec-v2%3Adevice%3Acooker%3A0000A00B%3Achunmi-eh1%3A1) · [本地数据源适配器](../examples/monitor-sources/README.md) · [python-miio 的型号支持](https://github.com/rytilahti/python-miio/pull/1018)

## 下载、重新导入和自定义数据

- 展开设备并点「下载设备数据」，即可获得该设备的 JSON，包括型号、采样时的读数和值的单位。程序生成的文件省略授权信息、连接地址和 Home Assistant 实体 ID。
- 「导入设备数据」支持重新导入这些文件，也接受符合 [Progress 指标格式](../spec/pdm-v0.1.schema.json) 的 JSON。选择要生成的卡片并可修改名称。文件中的倒计时显示采样时剩余的秒数。
- 「使用自定义数据 URL」打开现有的「URL 进度」组件。提供 Progress 指标格式的地址即可建立会刷新的卡片，例如局域网适配器输出的读数。

Progress 只读取设备数据。连接的 Home Assistant 授权凭据加密保存在当前浏览器，按 Progress 账号隔离。同步工作区可以保留卡片及设备绑定，换浏览器时可从设置重新授权。撤销可在 Home Assistant 用户资料的刷新令牌列表中完成。
