# Online `initrd` Patcher

Patch your Sony Walkman **NW-ZX300A** or **NW-WM1A** stock `initrd` backup (`bootimg.img`) into a musicOS dual-boot `bootui` image directly in your browser — without installing `zig`, `cpio`, or Python.

::: tip Looking for One-Stop Backup + Flashing over USB?
If your Walkman is connected in Root ADB (`diag` mode or musicOS), use the **[WebUSB Installer](./web-installer.md)** to back up, patch `initrd`, and write `rootfs` directly from your browser. Keep this offline patcher page if you prefer flashing `p8` manually via MediaTek Preloader.
:::

::: danger Always Back Up First
Never flash a patched `initrd` image without first completing a verified full backup (`verify.sh` = `0 problem(s)`) and a Preloader readback drill. See [First Installation](../guide/first-installation.md) and [Full Backup & Verification](../backup-recovery/backup.md).
:::

<P8Patcher lang="en" />
