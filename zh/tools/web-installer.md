# WebUSB 在线安装器

无需在电脑安装 `android-platform-tools`（`adb`）、`zig`、`cpio` 或 Python，直接使用 Chromium 内核浏览器即可为 Sony Walkman **NW-ZX300A** / **NW-WM1A** 完成全机备份、在线 `initrd`（`p8` / `bootui`）补丁刷写与 `p27` A/B 槽位 `rootfs` 安装。

配合原厂自带的 [`diag` 诊断测试模式](../modding/enable-adb.md)（Root ADB）或已安装的 musicOS 系统，全部读写均在浏览器本地经 WebUSB 直连完成。

::: danger 刷写前务必先完成备份
在为**当前这台机器**完成通过 MD5 校验的备份并另存副本到移动硬盘或 NAS 前，切勿写入 `p8`。单机校准区（`pro_info`、`nvram`、`nvp`、`seccfg`、`boot0`）无法跨机借用；若设备彻底无法开机，底层救砖仍需使用 [MediaTek Preloader（`flash_tool`）](../backup-recovery/recovery.md#_2-preloader-模式-主力救砖通道)。
:::

<WebInstaller lang="zh" />
