# SoC、启动链与机型对比

本节数据全部来自 NW-ZX300A 与 NW-WM1A 真机实测。

## 1. 启动链

两款机型使用同一套 MediaTek + Sony 引导链：

| 阶段 | 存储位置 | 内容与特征 |
|---|---|---|
| **① Preloader** | eMMC `boot0`（非用户区） | `EMMC_BOOT` 头 + 偏移 512 处 `BRLYT`；`boot1` 全 0 |
| **② LK（Little Kernel）** | 用户区 `p7`（`uboot`） | 384 KiB，偏移 8 处为 `LK` 标识 |
| **③ 内核 + initrd** | 用户区 `p8`（`bootimg`） | 16 MiB，MTK header + Sony Linux 3.10.26 + ramdisk |
| **④ 根文件系统** | 用户区 `p19`（`android`） | 800 MiB ext4，原厂只读挂载为 `/system` |

- 磁盘末尾 1 MiB 还保留了一份带 `PRELOADER` 头的尾部备份区。
- 只要 ① 完好，②③④ 损坏均可经 Preloader 救活；① 损坏才会回落到芯片掩膜 BROM。

---

## 2. NW-ZX300A 与 NW-WM1A 实测对比

| 规格项 | NW-ZX300A | NW-WM1A |
|---|---|---|
| **Sony 型号串** | `NW-ZX300Series` | `NW-WM1Z/WM1A` |
| **系统代号** | `BBDMP2_linux` / `BBDMP3_linux` | `BBDMP2_linux` |
| **SoC / CPU** | MediaTek **MT8590**（ARMv7 hard-float Cortex-A7，内核 `NR_CPUS=2`，最高 1300 MHz） | 同左 |
| **GPU** | ARM Mali-450（EGL/GLES2 fbdev） | 同左 |
| **内核** | Sony Linux 3.10.26（ATAGS，无 Device Tree） | 同左（不同 build host，ABI 一致） |
| **内存** | ~467 MB RAM，无 swap | ~468 MB RAM，无 swap |
| **eMMC 总容量** | 16 GB（30,777,344 扇区） | 128 GB（244,277,248 扇区） |
| **`p1`–`p28` 分区偏移** | `0x0 .. 0x92F80000` | **完全一致** |
| **`p29`（`/contents`）** | 12.4 GiB vfat | 114.2 GiB vfat |
| **运行时显示分辨率** | **480×800**（`U:480x800p-0`，`virtual_size=480,2400`） | **480×854**（原生 854×480 旋转，`U:480x854p-0`，`virtual_size=480,2592`） |
| **触摸屏坐标范围** | `event1`，raw max `959×1599` | `event1`（`synaptics-icx`），raw max `959×1707` |
| **音频 Codec / DAC** | `sony-soc-card` + **CXD3778GF**（原厂表 `ov_1290.tbl`） | 同族 **CXD3778GF**（独立校准与原厂表 `ov_127x.tbl` / `tc_1280.tbl`） |
| **无线硬件** | MT8590 CONSYS 2.4 GHz（BT 4.2 + 802.11 b/g/n 共天线） | 同左 |

> 尽管两机的 SoC、内核 ABI、`p1`–`p28` 分区偏移和 `/system` 驱动路径高度一致，**音频音量/调音表、电池放电曲线与单机校准分区均各自独立**，不能直接互拷混用。
