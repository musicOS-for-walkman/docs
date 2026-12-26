# 激活 Root ADB

获取原厂系统的 Root ADB 是执行在线备份（`backup.sh`）最省事的方式。

## 原厂系统的 ADB 机制

NW-ZX300A 与 NW-WM1A 的原厂 `p8` ramdisk 里**本来就内置了 `adbd`**，且 `default.prop` 配置为：

```ini
ro.secure=0
ro.debuggable=1
persist.sys.usb.config=adb
```

也就是说，只要 ADB 通道打开，`adb shell` 默认就是 `uid=0 (root)`，且 SELinux 关闭，不需要额外提权漏洞。

平时插电脑看不到 ADB，是因为 Sony UI 启动后会按设置把 USB gadget 切换为大容量存储模式（`054c:0bc0`）。

## 机型差异与开启方式

### 原厂自带的持久化开关

Sony 系统分区里自带两个切换脚本：

```bash
/system/vendor/sony/bin/AdbEnabler    # 设置 persist.sys.sony.icx.adb=1
/system/vendor/sony/bin/AdbDisabler   # 设置 persist.sys.sony.icx.adb=0
```

属性保存在 `/data/property/persist.sys.sony.icx.adb` 中，**完全可逆，不需要修改 `/system/build.prop`，也不需要刷定制内核**。开启并重启后，设备 USB ID 变为 `054c:0b8b`（ADB），同时保留完整原厂 UI、看门狗和服务。

### 不同固件起点的实操路径

| 设备当前状态 | 获取 ADB 的方式 |
|---|---|
| 已刷第三方 CFW（如 Walkman One）或 `userdebug` 固件 | 通常已默认开启 Root ADB，插线执行 `adb devices` 即可确认 |
| 纯净原厂固件（如 WM1A 3.02 / ZX300A 2.02） | 社区工具（如基于 `scsitool` / UPG 的 ADB 开启包或 LLUSBDAC 安装器）均通过写入上述同一属性 `persist.sys.sony.icx.adb=1` 开启；或先走 [Preloader 模式](../backup-recovery/recovery.md#_2-preloader-模式-主力救砖通道)直接备份分区，不必强求原厂 ADB |

## 验证连接

插上 USB 线后在主机执行：

```bash
adb devices
adb shell id
adb shell getprop ro.product.model
```

看到 `uid=0(root)` 即说明就绪，可以继续进行[全机备份](../backup-recovery/backup.md)。

## 原厂 ADB 环境的已知限制

在原厂系统下跑命令行工具时，注意以下几个实测限制（均已在 musicOS 提供的 `backup.sh` / `restore.sh` 中规避，手工敲命令时切勿踩坑）：

- **`adb pull` 有 4 GiB 上限**：老版 sync 协议使用 32 位长度字段，拉取 ≥ 4 GiB 文件会静默截断，不能直接拉整块 `p29`（`/contents`）。
- **`adb exec-out` 不可用**：会直接报 `error: closed`；`adb forward` 转发速率仅约 125 KB/s。
- **默认 `dd` 是受限的 toolbox 版本**：不识别 `bs=1M`（会当成 1 字节），且 `seek` 超过 2 GiB 会失败；涉及大偏移必须改用 `busybox dd`。
- **缺少常用 GNU 选项**：原厂没有 `sha256sum`，`rm` 不支持 `-f`（需用 `busybox rm -f`）。
