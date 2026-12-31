# 播放、前端与硬件音频

## 1. 守护进程与可插拔双前端

musicOS 采用前后端分离架构：
- **`musicosd`（守护进程）**：独占音频引擎、曲库 SQLite 索引、播放队列、电源与无线控制面，通过 `/run/musicos/core.sock` 提供 NDJSON JSON-RPC v2 接口。
- **`musicos-launcher`**：按 `/etc/musicos/frontends.json` 拉起当前前端，支持在**不断音**的情况下热切换界面。

内置两套风格截然不同的原生前端：

| 前端 | 二进制 | 定位与特点 |
|---|---|---|
| **默认前端** | `musicos-shell` | 基于 LVGL 9.6 + GLES2 60 fps 场景合成；提供完整系统设置（Wi-Fi、蓝牙、AirPlay、USB DAC、5 段 PEQ、存储/UMS、电源与日志）、深浅主题、原厂字体链与全屏可视化（示波器 / FFT / 横屏磁带） |
| **Classic 前端** | `musicos-ui-classic` | 零 LVGL 依赖的轻量化听歌前端（~206 KiB）：上半区 4:3 LCD 视窗（含 GLES2 3D Cover Flow 与抗锯齿倾斜封面），下半区虚拟 Click Wheel（同时支持触控直滑列表）。屏蔽繁琐硬件设置，需要调整系统时一键 `Switch to musicOS` 热切回默认前端 |

第三方开发者可基于 MIT 许可的 **`libmusicos_frontend.a`** 与 **`libmusicos_wire.a`** 编写完全独立的自定义前端，详见[系统架构与前后端通信](architecture-ipc.md)与[自制 UI 前端指南](custom-ui.md)。

---

## 2. 媒体库与会话

- **支持格式**：FLAC、ALAC、AAC-LC、MP3、WAV、OGG、Opus（由 Buildroot FFmpeg 解码；DSD 尚未对曲库开放）。
- **元数据与封面**：TagLib 解析多艺术家（`ARTISTS` / MusicBrainz ID）、`.m3u` 播放列表；异步生成 Lanczos-3 缩放的 JPEG/PNG 封面缩略图；在任意目录放置 `.musicos_rc` 可让扫描器忽略该目录。
- **队列与恢复**：支持叶子目录临时队列、确定性种子洗牌（重建队列不打乱顺序），重启后自动恢复队列与播放进度。

---

## 3. 原生音频链路与音量策略

- **显式原生直出**：`out_alsa` 直接打开 `hw:0,0`，按音源协商原生采样率（**44.1 / 48 / 88.2 / 96 / 176.4 / 192 kHz**）与位深（**S16 / S24 / S32**），严禁 ALSA 隐式重采样。
- **可听位置暂停与 Gapless**：内置 1 秒 `int32` PCM FIFO 与可听位置账本，暂停/seek 响应精准；同规格（同采样率、位深、声道）相邻曲目无缝衔接。
- **统一音量与双口识别**：
  - UI 音量直接对齐 CXD3778GF 硬件 `master volume`（`0..120` raw 步进，0.5 dB/步），支持机内步进校准。
  - 自动检测 **4.4 mm BTL** 与 **3.5 mm SE** 插口（优先级 `4.4 mm > 3.5 mm > 未插`），支持高低增益独立记忆；耳机全拔出时自动暂停本地播放。
- **按路由响度均衡**：支持 BS.1770 懒测量响度扫描，不同输出路由（3.5 mm / 4.4 mm / 蓝牙等）可设独立目标响度；硬件通路下补偿直接写入 DAC 音量表，不额外折损软件 PCM 精度。

---

## 4. 硬件 5 段参数均衡器（PEQ）

musicOS 默认绕过软件 EQ，直接写入 **CXD3778GF 硬件 tone RAM**（5 级硬件 biquad）：

- 开机由 `S89eq` 加载 GPL-2.0 辅助模块 `cxd3778gf_tone_apply.ko`，备份并恢复原厂基准表。
- 前端提供简洁视图与参数（频率 / Q 值 / 增益）专业视图，可按不同耳机保存多套命名档案，支持一键重置回原厂表。
- 自动跟随输出采样率切换 **44.1 kHz 族（含 88.2/176.4）** 与 **48 kHz 族（含 96/192）** 系数，并通过硬件音量表做自动 preamp 补偿防削波。
- 当输出切到蓝牙或 AirPlay 时（不经过本机 DAC），硬件 EQ 自动失效，不会伪装生效。

---

## 5. 双源混音

当外部音频输入（**USB DAC** 或 **蓝牙 A2DP Sink**）接入时，支持与机内本地播放共存混音：点击状态栏音量或按音量键会呼出全屏三推子音量弹窗，分别调节主音量、本地源与外部源比例。

---

## 6. 外部软件 DSP 音效引擎

musicOS 支持以独立低权限进程运行软件 DSP 插件（默认内置 `musicos-dsp-reverb`），在输出后端之前处理音频流，支持 1x 音效、有线整数倍升频以及看门狗故障无缝回退。详见：
- [音效与 DSP（使用指南）](../guide/sound-effects-dsp.md)
- [音频路由与信号链架构](audio-pipeline.md)
- [开发 DSP 音效插件](custom-dsp.md)
