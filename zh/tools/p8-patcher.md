# 在线 `initrd` 补丁工具

无需在电脑上安装 `zig`、`cpio` 或 Python，直接在浏览器中为你备份的原厂 Sony Walkman **NW-ZX300A** / **NW-WM1A** `initrd` 镜像（`bootimg.img`）打上 musicOS 双启动 `bootui` 补丁。

::: tip 需要直接在浏览器中备份并刷入设备？
若设备已进入 Root ADB（原厂 `diag` 模式或 musicOS），可直接使用 **[WebUSB 在线安装器](./web-installer.md)** 一站式完成备份抓取、`initrd` 刷写与 `rootfs` 写入；本页保留给希望离线生成镜像并通过 MediaTek Preloader 手动刷写的场景。
:::

::: danger 刷写前务必先完成全机备份
在 `verify.sh` 报告 **0 problem(s)** 且完成 Preloader 读取演练之前，切勿刷写 `initrd` 镜像。完整流程见[首次安装指南](../guide/first-installation.md)与[全机备份与校验](../backup-recovery/backup.md)。
:::

<P8Patcher lang="zh" />
