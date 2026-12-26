# Stock Firmware & UPG Channel

Alongside ADB and MediaTek Preloader, Sony Walkman players retain an official **UPG (`NW_WM_FW.UPG`) update mechanism**, useful when returning a player to clean stock firmware.

## 1. How UPG Updates Work

Sony's Windows firmware updaters place an encrypted `NW_WM_FW.UPG` archive at the root of `/contents/`, send a USB SCSI command to arm the update flag, and reboot into stock `p9` (`recovery`) to unpack and flash the firmware.

## 2. Reverting from Custom Firmware (Order Matters)

If your device has **Walkman One (MrWalkman)** or a similar CFW installed, **do not run Sony's official updater directly**:

- Walkman One replaces `fwpchk` with a version using modified keys/IVs, causing stock `NW_WM_FW.UPG` verification to fail.
- Always revert in two steps:
  1. Run the matching **StockRevert** package first (restores stock `fwpchk`).
  2. Run the **official Sony updater** (e.g., ZX300A v2.02 or WM1A v3.02).

After returning to clean stock firmware and letting the device initialize once, capture a fresh baseline via [Full Backup & Verification](../backup-recovery/backup.md).

## 3. Triggering UPG Updates from Linux

Copy `NW_WM_FW.UPG` to `/contents/`, then arm update mode using either method:

### Over ADB (`nvpflag`)

```bash
adb push NW_WM_FW.UPG /contents/
adb shell nvpflag fup 0x70555766
adb shell reboot
```

(`0x70555766` is Sony's `nvpflag` magic for entering firmware update mode.)

### Without ADB (`scsitool`)

With the device connected in USB Mass Storage mode, locate its `/dev/sgX` node and run:

```bash
scsitool -d -s nw-zx300 /dev/sgX do_fw_upgrade
```

(Adjust `-s` to match your model identifier in `scsitool`.)

## Upstream References

- UPG format & `upgtool`: [Rockbox SonyNWUPGTool](https://www.rockbox.org/wiki/SonyNWUPGTool.html)
- SCSI command tool: [Rockbox SonyNWDestTool](https://www.rockbox.org/wiki/SonyNWDestTool.html)
- Boot chain & `fwpchk` internals: [wampy `MAKING_OF.md`](https://github.com/unknown321/wampy/blob/master/MAKING_OF.md)
