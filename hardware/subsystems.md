# Subsystems & Kernel Constraints

## 1. Audio Subsystem (CXD3778GF)

The stock kernel builds ASoC card `sony-soc-card` with `snd_soc_cxd3778gf`, exposing 6 ALSA PCM devices:

| PCM | Name | Role |
|---|---|---|
| `hw:0,0` | `cxd3778gf-hires-out` | Hi-Res primary output (musicOS default) |
| `hw:0,1` | `cxd3778gf-standard` | Standard / system audio |
| `hw:0,2` | `dsdenc` | DSD encoder |
| `hw:0,3` | `cxd3778gf-dsd-out` | DSD output |
| `hw:0,4` | `cxd3778gf-icx-lowpower` | Low-power playback |
| `hw:0,5` | `cxd3778gf-icx-lowpower_test` | Low-power test |

- **Volume controls**: ALSA exposes `master volume` (`0..120` hardware DAC table, 0.5 dB/step) and `Master` (`0..100` percent).
- **Hardware Tone RAM**: CXD3778GF provides a 5-stage hardware biquad filter. Sony's stock driver exits early from `adjust_tone_control()` on `TYPE_Z`; musicOS loads an independent GPL-2.0 module (`cxd3778gf_tone_apply.ko`) to flush `/proc/icx_audio_cxd3778gf_data/tct_sg` into tone RAM.

### DSEE and Stock Audio Effects

Binary inspection of stock `/system` and Sony's GPL kernel confirms that **DSEE HX / AI, Clear Phase, DC Phase, Vinylizer, Dynamic Normalizer, and Sony's 10-band EQ are all CPU software DSP**, not hardware codec features:

- Implemented in proprietary `libSoundServiceFw.so` (`DseeHxCustom::*`, NEON fixed-point routines) and `libEffectCtrlDmp.so`, reading coefficients from `/system/vendor/sony/etc/effector_params/`.
- Only **S-Master amplification/gain, CXD3778GF 5-band tone RAM, and DNC noise cancellation** (`cxd3778gf_dnc_core.ko`) live in codec hardware/firmware.

---

## 2. Display, Touch & Physical Keys

- **Graphics**: `/dev/graphics/fb0` driven by Mali-450 triple-buffered EGL fbdev. Stock `/system/lib/libEGL.so` and `libGLESv2.so` symlink to `libMali_linux.so` (ARM hard-float glibc ABI).
  - Always place `/usr/lib` ahead of `/system/lib` in `LD_LIBRARY_PATH` so processes do not pick up stock glibc 2.23.
- **Input**:
  - Touchscreen nodes are discovered by evdev capability (`BTN_TOUCH` + `ABS_MT_POSITION_X/Y`) with raw bounds read from `EVIOCGABS`, never hardcoded.
  - Side playback/volume keys and HOLD come from `wm_key.ko` (`event4` `icx_key`), which **must be loaded with `eint_num_key_wake=6`** or key-wake EINT interrupts fail. The power key is handled separately via PMIC (`event0` `mtk-kpd`).
  - `icx_key` does not emit `EV_REP` auto-repeat events; volume hold-repeat is handled in userland.

---

## 3. Wireless (CONSYS) & USB Gadget

### MT8590 CONSYS (Bluetooth + Wi-Fi)
- Bluetooth 4.2 and 2.4 GHz 802.11 b/g/n share one CONSYS radio and a single inverted-F antenna arbitrated in hardware via PTA.
- Sony's kernel disables `CONFIG_BT` and `CONFIG_CFG80211` (stock Bluetooth runs proprietary userland MTK Blueangel over `/dev/stpbt`).
- Out-of-tree Linux wireless modules **must keep `struct net_device` and `struct net` layouts identical to stock** (strictly disabling `CONFIG_WIRELESS_EXT`, `RFKILL`, and `MAC80211`) to avoid ABI mismatches with stock closed-source modules.
- **Never `rmmod mtk_stp_wmt_soc` at runtime**; power off Wi-Fi by writing `0 > /dev/wmtWifi`.

### USB Gadget
- The kernel builds legacy `CONFIG_USB_G_ANDROID=y` with **no `CONFIG_USB_CONFIGFS`**.
- Built-in functions include `adb`, `mass_storage`, `audio_func` (Sony's UAC2 gadget, registering fixed ALSA **card 4 / PCM 0** when bound), `mtp`, `ptp`, `rndis`, and `ffs`.
- After `mem` resume, USB enumeration may stall until MTK OTG mode is cycled `0 → 1`.

---

## 4. Sony Linux 3.10.26 Hard Constraints

Userland software (C / Rust / Buildroot) targeting the stock 3.10.26 kernel must respect these verified limits:

| Kernel Constraint | Impact & Workaround |
|---|---|
| **No `CONFIG_DEVTMPFS`** | Never mount `devtmpfs`; populate `/dev` on `tmpfs` with static device nodes |
| **Legacy ext4 feature set** | Create ext4 images with `-O ^64bit,^metadata_csum,^orphan_file` |
| **glibc kernel version floor** | Enable `BR2_PACKAGE_GLIBC_KERNEL_COMPAT=y` in Buildroot, or binaries abort with `FATAL: kernel too old` |
| **`CONFIG_ANDROID_PARANOID_NETWORK=y`** | Non-root processes get `EACCES` on `AF_INET`/`AF_INET6` sockets unless granted supplementary group **`gid=3003` (`AID_INET`)** |
| **No `getrandom` (syscall 384 → `ENOSYS`)** | Rust/crypto stacks must fall back to `/dev/urandom`; `statx`, `renameat2`, `copy_file_range`, and `io_uring` are also absent |
| **`CONFIG_CPU_IDLE=n`** | CPU cannot enter deep idle outside `mem` suspend; keep network daemons on-demand and release suspend locks promptly |
| **No `/dev/watchdog`** | Hardware WDT is controlled via `/proc/wdk`; writing `1 10 30 0 0` disables it (confirm `enable=0`) |
