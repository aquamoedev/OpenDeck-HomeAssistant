# Home Assistant for OpenDeck 1.0.0

按本地 OpenDeck 2.15.0 源码 `87f4171` 和 OpenAction 插件协议开发。插件采用 HTML / JavaScript 入口，运行时由 OpenDeck 自带的 WebView 加载。清单声明 Windows、macOS 和 Linux，不需要额外安装 Node.js、Python 或 Home Assistant 自定义集成。

![状态图标](dist/icons.png)

## 安装和首次连接

1. 打开 OpenDeck 的插件管理界面，从本地文件安装 `dist/HomeAssistant-1.0.0.streamDeckPlugin`。也可在退出 OpenDeck 后，将整个 `eu.re0.homeassistant.sdPlugin` 目录复制到 OpenDeck 配置目录下的 `plugins` 中再启动。两种方式选一种。
2. 在 Home Assistant 的个人资料 → 安全 → 长期访问令牌中生成令牌。建议用仅具有所需实体访问及控制权限的账户。
3. 从 **Home Assistant** 分类拖一个动作到按键或旋钮位置。展开 **服务器连接**，输入地址，例如 `http://homeassistant.local:8123` 或 `https://ha.example.org`，粘贴令牌并点击 **保存并连接**。不要填写仪表盘页面地址。插件自动补上 `/api/websocket`。
4. 连接成功后，搜索友好名称或实体 ID，在列表中选择即可自动保存。手动输入完整 ID 后需点 **绑定**。每个实例单独绑定，旋钮步长可设为 1–100 个百分点。
5. 其他按键共用同一台 Home Assistant 的连接设置。修改服务器地址时需重新输入令牌，并核对已有实体是否与新服务器相符。单击 **刷新** 重读当前实体缓存，单击 **重新连接** 重新鉴权并获取快照。

**令牌存储**　宿主将令牌明文写入本机插件全局设置，不随单个动作的配置或安装包分发。不要分享含令牌的 OpenDeck 配置备份。远程访问使用受信任的 HTTPS 证书，HTTP 仅用于可信内网。停用时可在 Home Assistant 撤销令牌。

## 动作

| 位置 | 动作 | Home Assistant API | 显示或按压行为 |
| --- | --- | --- | --- |
| 按键 | 灯具开关 | `light.toggle` | 亮灯时黄色灯泡，关灯时灰色轮廓 |
| 按键 | 开关实体 | `switch.toggle` | 开启时绿色且滑块向右，关闭时灰色且滑块向左 |
| 按键 | 播放 / 暂停 | `media_player.media_play_pause` | 播放或缓冲时显示暂停，其他可用状态显示播放 |
| 按键 | 上一曲 | `media_player.media_previous_track` | 向前切歌 |
| 按键 | 下一曲 | `media_player.media_next_track` | 向后切歌 |
| 旋钮 | 灯具亮度 | `light.turn_on` 的 `brightness_pct`，降到 0 时 `light.turn_off` | 默认每格 5%，按下执行 `light.toggle` |
| 旋钮 | 播放器音量 | `media_player.volume_set` 的 `volume_level` | 默认每格 2%，按下执行 `media_player.volume_mute` 并反转 `is_volume_muted` |

亮度和音量限制在 0–100%。关灯后向右转会从 0 开始调亮。带显示条的旋钮通过 `$A1` 布局显示实体名称、状态图标及百分比或 `OFF`、`MUTE`、`OFFLINE`。实际显示取决于设备和驱动。使用 OpenDeck 的自定义图像覆盖可能遮住插件图标。

## 状态和排错

- 全部实例共用一条 WebSocket 连接。先订阅 `state_changed`，再读取 `get_states`。按键图标和旋钮显示以服务器回报为准。自动化、手机和实体开关产生的状态变化都会同步。
- 未绑定、断线、实体不存在、`unknown` 或 `unavailable` 时显示红色感叹号。网络断开会按 1–30 秒间隔退避重连，认证失败会停止重试，需填入有效令牌。使用反向代理时需允许 WebSocket 升级。
- 旋转按实体串行处理，65 毫秒内的连续同向输入合并。等待设备回报时，下一次调节可在 1.8 秒内基于已发送的目标值累加。断线会丢弃未执行的操作。失败或超时会提示，不自动重发切换和切歌指令。
- 灯具需支持调光，播放器需支持相应媒体控制。调节依赖 `brightness` 或 `volume_level`，静音切换依赖 `is_volume_muted`。若实体不报告这些属性，相关操作可能提示失败。可在 Home Assistant 开发者工具的状态和动作页核对。具体功能取决于设备集成。

## 从源码构建及验证

在项目根目录执行以下命令。开发环境使用 Python 3.10+、Pillow 及 Node.js 20+。

```sh
python -m pip install Pillow
node tests/replay.mjs
python build.py
```

构建脚本重新生成 13 个 PNG 图标，按文件白名单暂存并压缩，检查安装包根目录、CRC 和逐文件内容。安装包只包含运行文件。已安装 `opendeck-plugin-dev` 技能时，还可运行技能目录内的 `python scripts/check_bundle.py <安装包绝对路径>`。

浏览器测试可在工程目录运行 `python -m http.server 18861 --bind 127.0.0.1`，打开 `http://127.0.0.1:18861/tests/inspector.html` 查看 PASS 结果。测试使用模拟 OpenDeck 和 Home Assistant 报文，不访问家庭设备。完成后关闭测试服务器。

已在 Windows 上运行协议回放和 Edge 面板测试。未使用实际 OpenDeck 设备及真实 Home Assistant 实例验收，也未实测 macOS 或 Linux。实机验收建议绑定两盏不同的灯并从手机切换，再测试切歌、旋钮换向、按压、重启后的配置和断线恢复。

## 接口参考

[Home Assistant WebSocket API](https://contributors.home-assistant.io/core/internals/websocket-api/) · [灯具](https://www.home-assistant.io/integrations/light/) · [Switch](https://www.home-assistant.io/actions/switch.toggle/) · [播放器](https://www.home-assistant.io/integrations/media_player/) · [OpenAction](https://openaction.amankhanna.me/overview.html)
