# Full Backup & Verification

Before touching `p8` or any other partition, make a verified firmware-area backup of **your exact unit** and keep a copy off the machine.

::: danger Never cross-flash backups
`pro_info`, `nvram`, `nvp`, `seccfg`, and `boot0` contain per-unit model IDs, serial numbers, calibration data, and lock state. Never restore one player's backup onto another.
:::

## Why Dumping Individual Partitions Is Not Enough

The eMMC partition table does not live purely inside named partitions: the MBR sits in the first 512 KiB, extended logical partition records (**the EBR chain**) live in unallocated gaps between partitions, and the last 1 MiB of the disk holds a backup `PRELOADER` header (exact layout in [Partitions & EBR Gaps](../hardware/partitions.md)).

Concatenating `p1`–`p28` without those gaps zeroes out the EBR chain and makes `p26`–`p29` invisible to the kernel. A complete backup therefore captures:

- **`boot0.img` / `boot1.img`**: eMMC hardware boot partitions (`boot0` is the 4 MiB MediaTek Preloader)
- **`disk_head.img` / `disk_tail.img`**: disk MBR head + final 1 MiB reserved tail
- **`parts/p1..p28`**: all 28 firmware/system partitions (~2.3 GiB total, excluding music partition `p29`)
- **`firmware_area.img`**: contiguous flashable image covering `0x0 .. 0x92F80000` (start of disk to start of `p29`), suitable for one-shot Preloader recovery without touching music
- **`manifest.json`**: model, serial, sector offsets, byte lengths, and MD5 checksums

> `rpmb` (512 KiB) cannot be read or written via standard block interfaces and is not needed for recovery.

## 1. Capture Online Backup (Stock Root ADB)

`backup.sh` lives in `musicOS/tools/recovery/`. **Run it from stock Sony OS** (it reads `ro.model.number`, `ro.sony.version`, and `ro.serialno`, which musicOS `adbd` does not expose). The script is strictly read-only.

```bash
cd musicOS/tools/recovery

# Dump firmware area (p1..p28 + boot0/1 + disk head/tail + metadata)
OUT=/path/to/backup-dir ./backup.sh

# Optionally also copy /contents files
OUT=/path/to/backup-dir ./backup.sh --with-contents
```

Never commit backup directories to Git.

## 2. Build a Flashable `firmware_area.img`

Preloader tools (`flash_tool` / `mtk wf`) expect a contiguous image starting at address `0x0`:

```bash
python3 musicOS/tools/recovery/make-flashable.py <backup-dir> --skeleton <old-firmware_area.img>
```

This writes `firmware_area.img`, records its MD5 in `manifest.json`, and generates ready-to-run Preloader scripts under `<backup-dir>/restore/`.

::: warning Why `--skeleton` matters
Key EBR sectors (`0x400000` / `0x480000`) fall in the gaps between partition images. For your very first backup, read the raw head (or full `0x0..0x92F80000`) once via Preloader to serve as the skeleton; later backups of the same device can pass the earlier `firmware_area.img` to `--skeleton`.
:::

## 3. Verify Offline (Mandatory)

Verify every partition and assembled image on the host before trusting the backup:

```bash
./musicOS/tools/recovery/verify.sh <backup-dir>
```

Do not proceed with flashing until every entry reports `OK` with **0 problem(s)**.

## Backup Directory Layout

```text
<backup-dir>/
├── firmware_area.img     # 2.3 GiB, 0x0 .. p29 start, contiguous flashable image
├── parts/                # Individual p1..p28 partition dumps
├── restore/              # Generated Preloader restore scripts
├── boot0.img             # eMMC boot0 (MediaTek Preloader, 4 MiB)
├── boot1.img             # eMMC boot1 (4 MiB, normally all zero)
├── disk_head.img         # Disk header MBR/EBR
├── disk_tail.img         # Final 1 MiB reserved region
├── meta/                 # getprop, /proc/emmc, mounts, dump logs
└── manifest.json         # Model, serial, offsets, sizes, and MD5s
```
