# 原厂固件与 UPG 通道

除了 ADB 和 MediaTek Preloader，Sony Walkman 还保留了一套官方 **UPG（`NW_WM_FW.UPG`）固件更新机制**，常用于在刷回纯净原厂系统时兜底。

## 1. UPG 更新的工作方式

官方固件更新器（Windows `.exe`）本质上是把加密打包的 `NW_WM_FW.UPG` 放到设备 `/contents/` 根目录，再通过 USB SCSI 指令通知设备设置更新标志并重启，由原厂 `p9`（`recovery`）执行解包与刷写。

## 2. 从 CFW 退回官方固件的顺序限制

如果你的设备此前装过 **Walkman One（MrWalkman）** 等第三方固件，**绝对不能直接运行 Sony 官方更新器**：

- 第三方固件替换了校验程序 `fwpchk`（修改了密钥与 IV），直接刷官方 `NW_WM_FW.UPG` 会验签失败。
- 正确顺序必须分两步：
  1. 先刷对应机型的 **StockRevert** 包（恢复原厂 `fwpchk` 与签名环境）；
  2. 再刷 **Sony 官方固件包**（例如 ZX300A 官方 v2.02 / WM1A 官方 v3.02）。

> 退回纯净原厂并完成一次用户初始化后，建议立刻按[全机备份](../backup-recovery/backup.md)抓取一份干净的出厂基线备份。

## 3. Linux 下手动触发 UPG 更新

如果不使用 Windows 更新器，可以直接把官方镜像中提取的 `NW_WM_FW.UPG` 放入 `/contents/`，然后用以下两种方式之一触发更新模式：

### 有 ADB 时（经 `nvpflag`）

```bash
adb push NW_WM_FW.UPG /contents/
adb shell nvpflag fup 0x70555766
adb shell reboot
```

（`0x70555766` 是设备 `nvpflag` 约定的 firmware update 魔数。）

### 无 ADB 时（经 `scsitool`）

设备处于 USB 大容量存储模式时，查出对应的 `/dev/sgX` 节点并执行：

```bash
scsitool -d -s nw-zx300 /dev/sgX do_fw_upgrade
```

（WM1A 请按 `scsitool` 支持的机型标识替换 `-s` 参数。）

## 参考资料

- Rockbox UPG 格式与解包工具：[SonyNWUPGTool](https://www.rockbox.org/wiki/SonyNWUPGTool.html)
- Rockbox SCSI 工具：[SonyNWDestTool](https://www.rockbox.org/wiki/SonyNWDestTool.html)
- Walkman 启动链与 `fwpchk` 机制分析：[wampy `MAKING_OF.md`](https://github.com/unknown321/wampy/blob/master/MAKING_OF.md)
