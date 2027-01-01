# WebUSB Installer

Install or update **musicOS** on a Sony Walkman **NW-ZX300A** or **NW-WM1A** directly from a Chromium-based browser — without installing `android-platform-tools` (`adb`), `zig`, `cpio`, or Python.

Using the player's built-in stock `diag` mode (Root ADB) or an existing musicOS install, this page streams a verified firmware backup to your computer, patches `initrd` (`p8` / `bootui`) locally in browser memory, writes `p8` with staged + read-back MD5 verification, and installs the `rootfs` into `p27` A/B slots.

::: danger Always Back Up First
Do not write `p8` before completing a verified backup for **this specific Walkman** and copying it to a second drive or NAS. Per-unit calibration partitions (`pro_info`, `nvram`, `nvp`, `seccfg`, `boot0`) cannot be restored from another player. If the player ever fails to boot, hardware recovery still uses [MediaTek Preloader (`flash_tool`)](../backup-recovery/recovery.md#_2-preloader-mode-primary-unbrick-path).
:::

<WebInstaller lang="en" />
