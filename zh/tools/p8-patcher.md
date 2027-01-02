# 在线 `initrd` 补丁工具

在浏览器中为 **NW-ZX300A** / **NW-WM1A** 原厂 `initrd` 备份（`bootimg.img`）打上 musicOS 双启动补丁。全部处理在本地完成，不会上传任何文件。

::: tip 需要直接通过 USB 刷写？
已开启 Root ADB 时，可用[WebUSB 在线安装器](./web-installer.md)一站式完成备份、`initrd` 补丁与 `rootfs` 写入；本页用于离线生成镜像并经 Preloader 手动刷写。
:::

::: danger 刷写前先备份
确认 `verify.sh` 输出 **0 problem(s)** 并完成 Preloader 读取演练后再刷写。详见[首次安装](../guide/first-installation.md)与[全机备份](../backup-recovery/backup.md)。
:::

<P8Patcher lang="zh" />
