# WebUSB 在线安装器

在 Chromium 内核浏览器中通过 Root ADB（原厂 [`diag` 模式](../modding/enable-adb.md) 或 musicOS）为 **NW-ZX300A** / **NW-WM1A** 完成备份、`initrd` 引导补丁与系统安装。全部操作经 WebUSB 本地执行，不上传任何文件。

::: danger 刷写前先备份
请先为**当前设备**完成 MD5 校验备份并另存副本。若设备无法开机，底层救砖仍需使用 [MediaTek Preloader（`flash_tool`）](../backup-recovery/recovery.md#_2-preloader-模式-主力救砖通道)。
:::

<WebInstaller lang="zh" />
