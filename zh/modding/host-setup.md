# 主机环境与工具

开始任何读取或刷写操作前，先在主机准备好通信与底层刷机工具。本文以 Linux（Arch / Debian / Ubuntu）为例。

## 1. 必备软件

| 工具 | 用途 | 获取方式 |
|---|---|---|
| `adb`（`android-tools`） | 系统启动后执行备份、刷槽与日志采集 | 发行版包管理器直接安装 |
| `python3` | 备份校验、合成 `firmware_area.img`、打包 `initramfs` | 系统自带 |
| `flash_tool` + `DA.bin` | **主力底层工具**：Preloader 模式下读写任意地址 | 见下方说明（[mediatek_flash_tool](https://github.com/unknown321/mediatek_flash_tool)） |
| `mtkclient`（**限 1.63**） | 备选底层工具（含 MT8590 BROM payload） | [bkerler/mtkclient](https://github.com/bkerler/mtkclient) |
| `scsitool` | 无 ADB 时触发官方 UPG 更新模式 | [Rockbox SonyNWDestTool](https://www.rockbox.org/wiki/SonyNWDestTool.html) |

> **工具版本注意**：`mtkclient` 2.0.x 在同平台 Walkman（A40/A50）上存在 `USB Overflow` 报错；实测稳定通道是 `mediatek_flash_tool`（Linux 原生 CLI，无需 Python 依赖，搭配从 [wbrt](https://github.com/unknown321/wbrt) 提取的 `DA.bin`）。

## 2. Linux udev 权限规则

MediaTek Preloader 的 USB 节点（`0e8d:2000`）默认仅 `root` 可读写，且上电后窗口仅持续约 **1 秒**——手动敲 `sudo` 往往来不及，必须提前配置好权限并在插线前启动等待命令。

创建 `/etc/udev/rules.d/99-walkman.rules`：

```ini
# Sony Walkman ADB / UMS / UAC
SUBSYSTEM=="usb", ATTR{idVendor}=="054c", MODE="0666", TAG+="uaccess"
# MediaTek Preloader (0e8d:2000) & BROM (0e8d:0003)
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", MODE="0666", TAG+="uaccess"
```

重载规则：

```bash
sudo udevadm control --reload-rules
sudo udevadm trigger
```

同时确认系统未启用会抢占串口/CDC 设备的 `ModemManager`（或对其排除 `0e8d` 设备），否则可能打断 Preloader 握手。

## 3. 硬件连接建议

- **用稳固的 WM-Port 线缆与主板直连 USB 口**：不要接松动的前置面板或无供电 Hub。底层写回 `firmware_area.img` 耗时约 20–25 分钟，中途断线风险极高。
- **操作前保证电量 ≥ 50%**：Preloader 刷写期间设备不受系统充电管理控制。
- **Preloader / 备份阶段建议先取出 microSD 卡**，避免误操作或干扰启动时序。
