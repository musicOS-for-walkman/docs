# 硬件子系统与内核约束

## 1. 音频子系统（CXD3778GF）

原厂内核内置 ASoC 声卡 `sony-soc-card` 与 `snd_soc_cxd3778gf` 驱动，暴露 6 个 ALSA PCM 设备：

| PCM | 名称 | 用途 |
|---|---|---|
| `hw:0,0` | `cxd3778gf-hires-out` | Hi-Res 主输出（musicOS 默认输出口） |
| `hw:0,1` | `cxd3778gf-standard` | 标准/系统提示音 |
| `hw:0,2` | `dsdenc` | DSD 编码 |
| `hw:0,3` | `cxd3778gf-dsd-out` | DSD 输出 |
| `hw:0,4` | `cxd3778gf-icx-lowpower` | 低功耗通路 |
| `hw:0,5` | `cxd3778gf-icx-lowpower_test` | 低功耗测试 |

- **双音量控件**：ALSA 暴露 `master volume`（`0..120` 硬件 DAC 步进表，0.5 dB/步）与 `Master`（`0..100` 百分比）。
- **硬件 Tone RAM**：CXD3778GF 内置 5 段 biquad 硬件滤波器；原厂驱动在 `TYPE_Z` 下会跳过 `adjust_tone_control()`，musicOS 通过独立 GPL-2.0 模块 `cxd3778gf_tone_apply.ko` 直接刷写 `/proc/icx_audio_cxd3778gf_data/tct_sg`。

### DSEE 与原厂音效的真实实现

实测对原厂 `/system` 二进制与内核源码核对后的结论：**DSEE HX / AI、Clear Phase、DC Phase、Vinylizer、Dynamic Normalizer 与 Sony 10 段 EQ 全部是 CPU 上的软件 DSP**，并非独立硬件或 Codec 功能：

- 实现位于闭源 `libSoundServiceFw.so`（`DseeHxCustom::*`、NEON 定点滤波）与 `libEffectCtrlDmp.so`，参数文件位于 `/system/vendor/sony/etc/effector_params/`。
- 真正位于 Codec 硬件层的只有 **S-Master 耳放与增益、CXD3778GF 5 段 tone RAM、以及 DNC 降噪模块**（`cxd3778gf_dnc_core.ko`）。

---

## 2. 显示、触控与物理按键

- **图形栈**：帧缓冲节点为 `/dev/graphics/fb0`（Mali-450 三缓冲 EGL fbdev）。原厂 `/system/lib/libEGL.so` 与 `libGLESv2.so` 均指向 `libMali_linux.so`（ARM hard-float glibc ABI）。
  - 注意：`LD_LIBRARY_PATH` 必须把 `/usr/lib` 排在 `/system/lib` 之前，避免拉入原厂旧版 glibc 2.23。
- **输入设备**：
  - 触摸屏按 evdev 能力（`BTN_TOUCH` + `ABS_MT_POSITION_X/Y`）探测，范围从 `EVIOCGABS` 动态读取，不硬编码节点号。
  - 侧边播放/音量键与 HOLD 由 `wm_key.ko` 提供（`event4` `icx_key`），**必须带参数 `eint_num_key_wake=6` 加载**，否则侧键无中断唤醒；电源键走 PMIC（`event0` `mtk-kpd`）。
  - `icx_key` 驱动不发 `EV_REP` 连发事件，音量键长按连发需由用户态处理。

---

## 3. 无线（CONSYS）与 USB Gadget

### MT8590 CONSYS（蓝牙 + Wi-Fi）
- 蓝牙 4.2 与 2.4 GHz 802.11 b/g/n 共用同一块 CONSYS 射频与单倒 F 天线（硬件 PTA 共存仲裁）。
- 原厂内核关闭了 `CONFIG_BT` 与 `CONFIG_CFG80211`（原厂蓝牙走闭源用户态 MTK Blueangel + `/dev/stpbt`）。
- 启用 Linux 原生无线协议栈时，**必须在不修改 `struct net_device` / `struct net` 布局的前提下编译树外模块**（严格关闭 `CONFIG_WIRELESS_EXT`、`RFKILL`、`MAC80211`），否则会导致与原厂闭源内核模块 ABI 冲突。
- 运行中**严禁 `rmmod mtk_stp_wmt_soc`**；关闭 Wi-Fi 应写入 `0 > /dev/wmtWifi`。

### USB Gadget
- 内核仅编译了旧版 `CONFIG_USB_G_ANDROID=y`，**没有 `CONFIG_USB_CONFIGFS`**。
- 支持的内置 function 包括 `adb`、`mass_storage`、`audio_func`（Sony 定制 UAC2，绑定后固定注册为 ALSA **card 4 / PCM 0**）、`mtp`、`ptp`、`rndis`、`ffs`。
- 深度休眠唤醒后可能出现 USB 枚举丢失，需通过 MTK OTG mode `0 → 1` 重置恢复。

---

## 4. Sony Linux 3.10.26 内核硬约束（开发者必读）

在不替换原厂内核的前提下开发用户态程序（C / Rust / Buildroot），必须规避以下已实测的 3.10.26 限制：

| 内核特性 / 约束 | 实际影响与应对 |
|---|---|
| **无 `CONFIG_DEVTMPFS`** | 不可挂载 `devtmpfs`；`/dev` 使用 `tmpfs` + 预建静态设备节点 |
| **ext4 不支持新特性** | 制作镜像必须带 `-O ^64bit,^metadata_csum,^orphan_file` |
| **glibc 内核版本检查** | Buildroot 必须开启 `BR2_PACKAGE_GLIBC_KERNEL_COMPAT=y`，否则启动报 `FATAL: kernel too old` |
| **`CONFIG_ANDROID_PARANOID_NETWORK=y`** | 非 root 进程访问 `AF_INET` / `AF_INET6` 时会直接 `EACCES`，必须附加补充组 **`gid=3003`（`AID_INET`）** |
| **无 `getrandom`（syscall 384 → `ENOSYS`）** | Rust / 加密库必须支持回退到 `/dev/urandom`；同时缺失 `statx`、`renameat2`、`copy_file_range`、`io_uring` |
| **`CONFIG_CPU_IDLE=n`** | 未进入 `mem` 休眠时 CPU 无法进深空转，长驻网络服务必须按需启停并谨慎持有防休眠锁 |
| **硬件看门狗（WDT）无 `/dev/watchdog`** | 原厂靠 `/proc/wdk` 操控；写入 `1 10 30 0 0` 可关闭 WDT 并读回 `enable=0` 确认 |
