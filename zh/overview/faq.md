# 常见问题与许可边界

## 常见问题

### 刷 musicOS 会破坏原厂系统或抹掉音乐吗？
正常流程**不会**。
- 原厂 `/system`（`p19`）和 `/data`（`p28`）只读不写。
- musicOS 系统镜像和配置存在 `p27`（原厂空置的 `option3` 分区），音乐目录 `p29`（`/contents`）保持原样。
- 唯一改写的引导分区是 `p8`（16 MiB），随时可用备份的 `bootimg.img` 写回还原。

### 为什么不直接支持 DSEE HX / Sony 10 段 EQ？
Sony 的 DSEE、Clear Phase、Vinylizer 和 10 段 EQ 全是闭源用户态 CPU 运算，深度耦合在 `libSoundServiceFw.so` 与原厂服务框架中。musicOS 的取向是保留纯净 ALSA 直出，并直接控制 CXD3778GF 硬件的 5 段 biquad tone RAM，省电且不引入闭源依赖。

### 为什么内置 Wi-Fi 之前用不了，现在却可以？
MT8590 的 CONSYS 射频芯片和天线本身同时支持 2.4 GHz Wi-Fi 与蓝牙 4.2，原厂 `/system/etc/firmware/WIFI_RAM_CODE_8590` 也自带了 Wi-Fi 固件，只是 Sony 在内核配置和系统里屏蔽了它。musicOS 通过不破坏原厂 ABI 的树外内核模块将其重新启用。

### 为什么不支持直接放成品刷机包？
Walkman 的引导链、Mali 图形库、DAC 音量表与射频固件均为 Sony / MediaTek 专有资产。开源仓库不分发任何厂商二进制；构建脚本在编译期使用空链接桩，设备运行时从本机只读 `/system` 动态读取所需文件。

### 刷坏了能救回来吗？
只要不动 `boot0`（Preloader），`p8` 或系统区写坏都可以通过 MediaTek Preloader 模式（无需开机、无需 ADB）在电脑上写回备份救活。具体分级见[变砖分级与恢复](../backup-recovery/recovery.md)。

---

## 开源许可与商标边界

musicOS 按组件划分许可证，而非对全仓库套用单一协议（完整条款以代码仓根目录 `LICENSE.md` 和 `THIRD_PARTY_NOTICES.md` 为准）：

| 组件 | 许可 | 说明 |
|---|---|---|
| 播放器核心（`musicosd`、原生与 Classic 前端、`musicos-airplayd`、平台层等） | **GPL-3.0-or-later** | 附带仅针对设备原厂 EGL/GLES/Mali 的链接例外 |
| 生态与网络组件（前端 C SDK、wire 层、IPC 协议规范、`webd`、`webui`） | **MIT** | 允许第三方自由开发独立开源或闭源前端与客户端 |
| 内核模块（`hci_stp`、`cxd3778gf_tone_apply` 及 Sony/Linux 衍生补丁） | **GPL-2.0-only** | 严格沿用上游内核许可，不重授权为 GPLv3 |
| Sony / MediaTek 专有固件、驱动、校准数据与商标 | 非开源 | 不随项目分发，无再分发授权 |

> Sony、Walkman、Apple、AirPlay 等名称及商标归各自权利人所有。本项目与 Sony 或 Apple 无任何关联或背书关系。
