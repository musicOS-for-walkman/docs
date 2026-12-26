# Recovery & Unbricking

Recovery depends on how deep in the boot chain the failure is. As long as `boot0` (Preloader) is intact, broken kernels, rootfs images, or partition tables can all be recovered over USB.

## Recovery Levels

| Level | Symptom | Channel | Tool | Verification |
|---|---|---|---|---|
| **1. Soft issue** | OS boots, root ADB works | ADB block-device write | `tools/recovery/restore.sh` | Verified |
| **2. Won't boot (Preloader intact)** | Dead screen / bootloop, `0e8d:2000` on USB | **MTK Preloader + DA (primary)** | `flash_tool` / `mtkclient 1.63` | Read & write verified |
| **3. Preloader damaged** | `boot0` corrupted, falls back to `0e8d:0003` | SoC mask **BROM** | `mtkclient` (`0x8590` payload) | Upstream support; untested |
| **4. Update mode only** | Stuck in update progress or UMS | Official UPG + SCSI | StockRevert / Sony updater / `scsitool` | Official mechanism |

---

## 1. OS Boots: ADB Restore

Use the unified script `musicOS/tools/recovery/restore.sh`. Before writing a single byte, it verifies **model, serial number, manifest size/MD5**, and `/proc/mounts`, refusing to overwrite mounted partitions.

```bash
cd musicOS/tools/recovery

# Inspect partitions in a backup
./restore.sh <backup-dir> list

# Restore boot partitions only (most common)
./restore.sh <backup-dir> bootimg recovery

# Restore firmware partitions (skips android/contents/usrdata/cache/var/db)
NO_REBOOT=1 ./restore.sh <backup-dir> all
```

Fix a bootloop caused by a dirty `misc` partition:

```bash
MUSICOS_EXPECT_SERIAL=<YOUR_SERIAL> \
  ./fix-bootloop.sh misc <backup-dir>
```

> Never overwrite mounted `android` (`p19`), `var`, `db`, or `usrdata` (`p28`) from a live system; use Preloader mode instead.

---

## 2. Preloader Mode (Primary Unbrick Path)

Works even when the OS and kernel cannot boot at all.

### Entering Preloader Mode (Verified on MT8590)

1. **Start the host flash command first** so it is waiting for the device (the Preloader USB window lasts only **~1 second**).
2. Remove the microSD card and **power off completely** (long-press Power to force shutdown if hung).
3. **Hold `Volume -` + `Play/Pause`**.
4. Plug in the USB cable; release once the tool catches the handshake.

Host `dmesg -w` will show:

```text
idVendor=0e8d, idProduct=2000
Product: MT65xx Preloader
```

### Flashing with `flash_tool` (Recommended)

Restore a single partition (e.g., `p8 bootimg`, takes seconds):

```bash
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R -F <backup-dir>/parts/bootimg.img
```

Restore the full `firmware_area.img` (`0x0 .. p29` start, ~2.3 GiB at ~1.7 MB/s, ~20–25 min, **leaves music untouched**):

```bash
flash_tool -n -d DA.bin -a 0 -l 0x92f80000 -R -F <backup-dir>/firmware_area.img
```

> Dump `-a` (offset) and `-l` (length) for any partition from `manifest.json`:
> ```bash
> python3 -c "import json; m=json.load(open('<backup-dir>/manifest.json')); \
>   print('\n'.join(f\"{p['name']:<10} -a 0x{p['start_sector']*512:x} -l 0x{p['bytes']:x}\" for p in m['partitions']))"
> ```

### Flashing with `mtkclient` (Alternative, v1.63 Only)

```bash
# Single partition
mtk w <backup-dir>/parts/bootimg.img bootimg

# Full firmware area
mtk wf <backup-dir>/firmware_area.img
```

---

## 3. BROM Mode (Last Resort)

If `boot0` is destroyed, the MT8590 falls back to its immutable on-chip BROM (`0e8d:0003`). `mtkclient` ships a `0x8590` payload capable in theory of rewriting `boot0` and full flash, though this path has not been hardware-tested here.

> musicOS and `bootui` never touch `boot0`. Do not manually clear `/sys/block/mmcblk0boot0/force_ro` unless you know exactly why you are doing it.

---

## 4. Official UPG Fallback

If the player can still reach Sony's update path, follow [Stock Firmware & UPG Channel](../modding/stock-firmware.md) (running StockRevert first if Walkman One was previously installed).

---

## Recommended: 5-Minute Recovery Drill Before Modding

Test your Preloader chain while the device is healthy instead of gambling when it is bricked:

1. Verify udev rules from [Host Setup & Tools](../modding/host-setup.md).
2. Read the first 4 MiB over Preloader (`flash_tool -d DA.bin -a 0x0 -l 0x400000 -D test_head.bin`) and confirm its MD5 matches `disk_head.img` in your backup.
3. *(Optional)* Flash your backed-up `parts/logo.img` back to `p12` (`-a 0x4800000 -l 0x300000`) and read it back to verify MD5. `logo` does not affect booting, making it the safest write-path test target.
