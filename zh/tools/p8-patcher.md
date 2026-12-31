# 在线 `p8` 引导镜像补丁工具

无需在电脑上安装 `zig`、`cpio` 或 Python，直接在浏览器中为你备份的原厂 Sony Walkman **NW-ZX300A** / **NW-WM1A** `p8` 镜像（`bootimg.img`）打上 musicOS 双启动 `bootui` 补丁。

::: tip 隐私与本地执行声明：不会上传你的磁盘镜像到任何服务器
**本页面脚本绝不会将你的 `p8` / `bootimg.img` 磁盘镜像上传到任何服务器，所有处理仅在你的浏览器本地内存中完成。**
- 页面仅从当前静态站点加载约 65 KiB 的纯开源 musicOS overlay 文件（`init`、`boot.sh`、`bootui`、`bootshow`，零索尼私有文件），并在本地逐文件核对 SHA-256。
- Android / MTK 引导头解析、`newc` CPIO ramdisk 解包与修改、gzip 重压缩以及 16 MiB 镜像封装，全部通过浏览器内置的 Web Streams（`DecompressionStream` / `CompressionStream`）与 Web Crypto（`crypto.subtle`）在本地完成。
- 页面加载后甚至可以**断开网络离线使用**，也可以打开浏览器开发者工具（DevTools → Network）核实没有任何上传请求。
:::

<P8Patcher lang="zh" />

---

## 本工具在本地执行的具体改动

浏览器脚本与主仓库中的 [`initramfs/build.sh`](https://github.com/musicOS-for-walkman/musicOS/blob/main/initramfs/build.sh) 及 [`initramfs/mkboot.py`](https://github.com/musicOS-for-walkman/musicOS/blob/main/initramfs/mkboot.py) 执行完全一致的确定性步骤：

1. 原样保留你备份中的原厂 Sony 内核（`ANDROID!` 头 + 内核段）与 512 字节 **MTK `ROOTFS` gap 头**。
2. 正确解析 SVR4 `newc` CPIO 硬链接组（如 `/init` 与 `/sbin/ueventd` 硬链接），将原厂 `/init` 保存为 `/init.real`（`0700`，重复补丁旧版 musicOS `p8` 时保持 `/init.real` 不被覆盖），并将 `/sbin/ueventd` 替换为指向 `/init.real` 的符号链接。
3. 清理旧版镜像中残留的内置驱动/库文件（`lcd.ko`、`wm_key.ko`、`libMali_linux.so` 等；新版 musicOS 均在开机时从 `/system` 分区动态加载）。
4. 写入经 SHA-256 校验的开源 musicOS 文件（`/init`、`/boot.sh`、`/bootui`、`/bootshow`），按所选机型匹配屏幕分辨率（ZX300A `480×800` / WM1A `480×854`）。
5. 重新打包 `newc` CPIO 与 gzip，更新 MTK `ROOTFS` 头与 Android 引导头长度字段，校验不超过 16 MiB 上限并补零输出精确的 `16,777,216` 字节刷写镜像（`boot-initramfs-*-16m.img`）。

::: danger 刷写前务必先完成全机备份
在 `verify.sh` 报告 **0 problem(s)** 且完成 Preloader 读取演练之前，切勿刷写 `p8`。完整流程见[首次安装指南](../guide/first-installation.md)与[全机备份与校验](../backup-recovery/backup.md)。
:::
