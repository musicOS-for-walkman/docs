# bootui Menu & UMS Mode

`bootui` is the native EGL/fbdev boot menu and rescue console running inside `p8` initramfs, adapted to both **480×800 (ZX300A)** and **480×854 (WM1A)**.

## Menu Items & Controls

On power-on, `bootui` starts a 10-second countdown focusing the last selected target (`/contents/musicOS/boot.default`):

| Item | Action |
|---|---|
| `musicOS Slot-A` | Boot Slot-A rootfs (shows `(missing)` if absent) |
| `musicOS Slot-B` | Boot Slot-B rootfs |
| `Sony Walkman` | Set `boot.once=sony` and reboot into stock `/init.real` |
| `Boot log` | Display combined `/contents/musicOS/boot.log` and current `/tmp/boot.log` |
| `UMS mode` | Enter standalone USB Mass Storage mode without booting any OS |
| `Shutdown` | Sync and power off |

- **Controls**: tap directly on the touchscreen, or navigate with `Volume +`/`Volume -` and confirm with `Play/Pause` (any input cancels the 10-second countdown).
- **HOLD switch**: no longer selects the boot target; kept purely as a hardware switch state.
- **Diagnostics**: `bootui` writes logs to `/contents/musicOS/bootui.log` (falling back to `/tmp/bootui.log` while `/contents` is unmounted).

---

## Standalone UMS Mode

`UMS mode` exposes device storage to a host PC **without booting Sony OS or musicOS** — ideal for bulk music transfers or offline partition repair.

### Exportable LUNs

| Checkbox | Block Device | Access | Notes |
|---|---|---|---|
| `Internal storage` | `mmcblk0p29` (`/contents`) | Writable (`ro=0`) | Exposes music storage only |
| `Whole eMMC` | `mmcblk0` (raw disk) | **Writable (red warning)** | Host writes take effect immediately with zero protection; mutually exclusive with `Internal storage` |
| `SD card` | `mmcblk1` (whole card) | Writable (`ro=0`) | Exposes external microSD card |

All options start unchecked. Select desired LUNs and press `Enable USB LUN` to activate.

### Mount Safety Guards

To prevent concurrent host/device filesystem corruption, `bootui` enforces four safeguards:

1. **Mandatory unmount before export**:
   - Exporting `p29` requires unmounting `/contents`; failure aborts and rolls back.
   - Exporting `Whole eMMC` additionally unmounts `/opt3` (`p27`, where rootfs slots and state live); failure aborts.
2. **Read-only `/system` warning**: because `bootui` itself maps Mali EGL libraries from `/system/lib`, `/system` stays mounted read-only during whole-eMMC export with a persistent red banner (`p19 /system stays mounted (ro): do not write it`). **Do not modify `p19` from the host.**
3. **Locked exit while active**: checkboxes freeze and `Back` is disabled while LUNs are active, preventing `switch_root` with live USB LUNs. Safely eject on the host, then select `Stop UMS mode`.
4. **Remount verification**: `Stop` remounts `/contents` and `/opt3` and verifies `/proc/mounts`; if remounting fails, `Back` remains disabled so you can retry `Stop`.
