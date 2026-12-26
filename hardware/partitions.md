# Partitions, EBR Gaps & Boot Logo

## 1. Key Offsets Quick Reference (ZX300A & WM1A)

Start offsets and lengths for `p1`–`p28` are **identical** on both NW-ZX300A and NW-WM1A; only `p29` scales with eMMC capacity:

| Partition | Name | Byte Offset (`-a`) | Length (`-l`) | Purpose | Criticality |
|---:|---|---:|---:|---|---|
| `p7` | `uboot` | `0x2120000` | `0x60000` (384 KiB) | LK bootloader | Highest (do not touch) |
| `p8` | `bootimg` | `0x2180000` | `0x1000000` (16 MiB) | Kernel + initramfs (**only boot partition musicOS modifies**) | Highest |
| `p9` | `recovery` | `0x3180000` | `0x1000000` (16 MiB) | Stock UPG recovery environment | High |
| `p12` | `logo` | `0x4800000` | `0x300000` (3 MiB) | Boot splash & charging sprites | Low |
| `p19` | `android` | `0x6200000` | `0x32000000` (800 MiB) | Stock `/system` (read-only) | Highest |
| `p27` | `option3` | `0x50780000` | `0x40000000` (1 GiB) | Unused Sony option area; musicOS mounts as `/opt3` | Medium |
| `p28` | `usrdata` | `0x90780000` | `0x2800000` (40 MiB) | Stock `/data` (contains `BT_Addr`; musicOS never writes) | High |
| `p29` | `contents` | `0x92F80000` | 12.4 GiB / 114.2 GiB | User music storage `/contents` (vfat) | Media |

> The unified `firmware_area.img` boundary is `0x0 .. 0x92F80000` (~2.3 GiB).

## 2. Full 29-Partition Table

| # | Name | Start Sector | Size | Role | Unit-Unique |
|---:|---|---:|---:|---|:---:|
| 1 | `ebr1` | `0x400` | 1 KiB | Extended partition table head | |
| 2 | `pro_info` | `0x2800` | 3 MiB | Model, region, serial number | **Yes** |
| 3 | `nvram` | `0x4000` | 5 MiB | RF & hardware calibration NVRAM | **Yes** |
| 4 / 5 | `protect_f` / `protect_s` | `0x6800` / `0xb800` | 10 MiB ×2 | Protected areas | |
| 6 | `seccfg` | `0x10800` | 128 KiB | Bootloader lock state | **Yes** |
| 7 | `uboot` | `0x10900` | 384 KiB | LK bootloader | |
| 8 | `bootimg` | `0x10c00` | 16 MiB | Kernel + initrd | |
| 9 | `recovery` | `0x18c00` | 16 MiB | Stock recovery / UPG updater | |
| 10 | `sec_ro` | `0x20c00` | 6 MiB | Security read-only | |
| 11 | `misc` | `0x23c00` | 512 KiB | Boot mode / commands | |
| 12 | `logo` | `0x24000` | 3 MiB | Boot & charging graphics | |
| 13 | `expdb` | `0x25800` | 10 MiB | Crash dump area | |
| 14 / 15 | `tee1` / `tee2` | `0x2a800` / `0x2d000` | 5 MiB ×2 | TrustZone | |
| 16–18 | `kb` / `dkb` / `xhrome` | `0x2f800` … | 1 MiB ×3 | Keyboxes | |
| 19 | `android` | `0x31000` | 800 MiB | Stock `/system` (ext4) | |
| 20 | `cache` | `0x1c1000` | 28 MiB | Cache | |
| 21 | `cm4` | `0x1cf000` | 512 KiB | Coprocessor firmware | |
| 22 | `nvp` | `0x1cf400` | 15 MiB | NVRAM parameters (model/region/audio) | **Yes** |
| 23 | `var` | `0x1d6c00` | 110 MiB | Stock `/var` | |
| 24 | `db` | `0x20dc00` | 100 MiB | Stock media database | |
| 25 / 26 | `option1` / `option2` | `0x23fc00` … | 8 / 128 MiB | Sony option partitions | |
| 27 | `option3` | `0x283c00` | 1 GiB | Sony option partition (musicOS slots & state) | |
| 28 | `usrdata` | `0x483c00` | 40 MiB | Stock `/data` | |
| 29 | `contents` | `0x497c00` | Remainder | Internal music storage (vfat) | |

## 3. Hidden Structures in Unallocated Gaps

Three unallocated regions carry essential metadata and **must not be zeroed**:

| Range | Contents |
|---|---|
| `0 – 512 KiB` (sectors `0–1024`) | MBR (sector 0) and reserved space |
| `512 KiB – 5 MiB` (and `0x400000` / `0x480000`) | **EBR chain** (logical partition table; losing it hides `p26`–`p29` from Linux) |
| Final 1 MiB of user area | Sony reserved tail containing a secondary `PRELOADER` header |

## 4. `p12 logo` Container Format

`p12` is a MediaTek `LOGO` container rather than a standard image file:

```text
0x000  58 88 16 88 (LE)   MTK image magic (shared with uboot/bootimg)
0x004  u32 payload_size
0x008  "LOGO"
0x028  0xFF padding up to 0x200
0x200  u32 count (39), u32 total, u32 offset[39], followed by 39 zlib streams
```

Each zlib stream decompresses to a **raw little-endian RGB565 bitmap** with no per-image header: 17 full-screen `480×854` frames (WALKMAN splash, MTK "Loading…") plus battery charging sprites.
