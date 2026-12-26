# 电源管理与存储布局

## 1. 屏幕、CPU 与休眠策略

### 屏幕与按键行为
- **状态迁移**：`ACTIVE → DIM → SCREEN_OFF`（变暗与熄屏超时可在设置页调整）。
- **熄屏下电**：`SCREEN_OFF` 经 180 ms 背光淡出后调用 `MTKFB_POWEROFF` 切断面板供电；此时触摸被忽略，侧边音量/切歌键**静默生效不亮屏**，仅短按电源键唤醒屏幕。
- **电源键长按 1.5 秒**：弹出关机/重启对话框。

### CPU 调频策略
- **亮屏性能三档**：默认 `perf_mode=0` 亮屏锁频 `1300 MHz` 保证 60 fps 流畅度；`perf_mode=1` 仅在触摸交互至松手后 600 ms 内锁频；`perf_mode=2` 完全交由内核 governor。
- **熄屏播放保护**：播放中熄屏不进入系统挂起，而是关闭 `cpu1` 并将 `cpu0` 上限降至 `747.5 MHz`；若检测到 ALSA xrun，自动按 `747.5 → 1040 → 1300 MHz → 开启 cpu1` 阶梯升频防卡顿。

### 深度休眠（`autosleep=mem`）与空闲关机
- **休眠条件**：熄屏、未播放、电池供电且无活跃抑制锁（如 Wi-Fi `keep_awake`、AirPlay 或 Web 传输租约）持续 10 秒后，通过释放 wake lock 触发内核 `autosleep=mem`。
  - **当前默认关闭（`auto_suspend=0`）**：因原厂 Mali `eglTerminate` 在多次休眠唤醒后偶发卡死，出厂保持关闭，待根治后默认开启。
- **12 小时空闲关机**：基于 `CLOCK_BOOTTIME` 计时（可选“播放时也计时”），配合持久化 `/dev/alarm` 实现睡眠中到期唤醒关机。

### 低电量双层保护与安全关机
- **第一层（`musicosd`）**：`10%` 弹窗提醒，`3%` 或 `3.40 V` 触发 10 秒倒计时有序关机。
- **第二层（独立守护 `S89battd`）**：即使播放器进程崩溃，连续 3 次读到 `1%` 或 `3.35 V` 仍会强制执行安全关机，防止电池过放。
- **统一关机入口**：所有关机/重启均经 `/usr/bin/musicos-shutdown`（12 秒硬上限），按序停止服务、`sync`、卸载可写卷并将 `/contents` 重挂为只读后再断电。

---

## 2. 存储分层与持久化布局

musicOS 严格隔离原厂分区、系统状态与用户曲库，实现运行时“零常驻引用 `p29`”：

| 分区 | 挂载点 | 读写策略 | 存放内容 |
|---|---|---|---|
| `p19`（`android`） | `/system` | **全程只读** | 原厂驱动、Mali EGL、DAC 音量/调音表、Wi-Fi/BT 固件 |
| `p28`（`usrdata`） | `/run/p28`（临时） | **严禁写入**（`ro,noload`） | 仅启动时只读提取原厂 `BT_Addr` |
| `p27`（`option3`，~1 GiB ext4） | `/opt3` | `rw` | **A/B Rootfs 槽位**（`/opt3/musicOS/rootfs-{a,b}.ext4`）与**全部持久化状态**（`/opt3/musicOS/data/`） |
| `p29`（`contents`，vfat） | `/contents` | `rw`（UMS 时可卸载） | 用户音乐（`/contents/Music`）、引导标志（`boot.default`）与调试 scratch（`data.ext4`） |
| `mmcblk1p1`（外置 SD，exFAT/FAT） | `/contents_ext` | `rw`（按设置自动挂载） | 外置曲库（`/contents_ext/MUSIC`） |

### 持久化状态目录（`/opt3/musicOS/data/`）

所有用户数据与缓存均收敛于此，升级或切换 A/B rootfs 槽位时配置**全部保留**：

- 曲库与响度数据库：`library.db`、`loudness.db`
- 音频与 EQ 配置：`audio.conf`、`volume.conf`、`volume_cal_*.conf`、`eq/`、`dac/ovt.bin`
- 外观与系统配置：`display.conf`、`theme.conf`、`font.conf`、`font.otf`、`power.conf`、`storage.conf`、`usbdac.conf`、`session.*`
- 无线与安全凭据：`bluetooth/`、`wifi/{prefs.json,wpa_supplicant.conf}`、`ssh/`、`web/`

> 正因为字体、日志、数据库与固件缓存全部迁出 `p29`，运行时开启 USB 大容量存储才能干净卸载 `/contents`，把内部存储以**可写模式**交给电脑。
