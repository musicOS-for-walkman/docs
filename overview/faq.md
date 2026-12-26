# FAQ & Licensing

## Frequently Asked Questions

### Will installing musicOS wipe my music or overwrite the stock OS?
No, not under normal installation:
- Stock `/system` (`p19`) and `/data` (`p28`) are mounted read-only and never modified.
- musicOS slot images and persistent state live on `p27` (Sony's unused `option3` partition), leaving your music partition `p29` (`/contents`) intact.
- The only modified boot partition is `p8` (16 MiB), which you can restore at any time from your backed-up `bootimg.img`.

### Why not keep DSEE HX or Sony's 10-band EQ?
DSEE, Clear Phase, Vinylizer, and Sony's 10-band EQ are closed-source CPU software DSP tightly coupled to `libSoundServiceFw.so` and Sony's internal service stack. musicOS opts for clean ALSA output and direct control of the CXD3778GF hardware 5-band biquad tone RAM instead.

### How does Wi-Fi work on a Walkman that never advertised Wi-Fi?
The MT8590 CONSYS radio and 2.4 GHz antenna already support both Bluetooth 4.2 and 802.11 b/g/n, and Sony even ships `/system/etc/firmware/WIFI_RAM_CODE_8590` on `/system` — it was simply turned off in the stock kernel config and userland. musicOS enables it via ABI-safe out-of-tree kernel modules.

### Why are there no ready-to-flash firmware bundles?
Bootloaders, Mali libraries, DAC tables, and radio firmware are Sony/MediaTek proprietary assets. The repository contains zero vendor binaries: builds link against empty stubs and load stock binaries read-only from `/system` on the device itself.

### Can a bricked player be recovered?
As long as `boot0` (Preloader) is intact, a broken `p8`, rootfs, or even partition table can be recovered over USB via MediaTek Preloader mode without booting the OS. See [Recovery & Unbricking](../backup-recovery/recovery.md).

---

## Licensing & Trademarks

musicOS uses component-specific licenses rather than one blanket license (refer to `LICENSE.md` and `THIRD_PARTY_NOTICES.md` in the code repository for authoritative terms):

| Component | License | Notes |
|---|---|---|
| Core player (`musicosd`, LVGL & Classic frontends, `musicos-airplayd`, platform layer) | **GPL-3.0-or-later** | Includes a narrow additional permission for linking stock Sony EGL/GLES/Mali |
| Ecosystem & web components (Frontend C SDK, wire lib, IPC spec, `webd`, `webui`) | **MIT** | Allows third-party open-source or proprietary frontends and clients |
| Kernel modules (`hci_stp`, `cxd3778gf_tone_apply`, Sony/Linux-derived patches) | **GPL-2.0-only** | Preserves upstream kernel terms; never relicensed to GPLv3 |
| Sony / MediaTek firmware, libraries, calibration data, trademarks | Proprietary | Not redistributed or licensed by this project |

> Sony, Walkman, Apple, and AirPlay are trademarks of their respective owners. This project is not affiliated with or endorsed by Sony or Apple.
