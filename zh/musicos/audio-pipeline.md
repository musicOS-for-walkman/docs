# 音频路由与信号链架构

本文完整说明 `musicosd` 内部的音频路由与信号处理链路：明确每一个处理节点的**上下游关系**、**输入/输出 PCM 格式与采样率**，以及在不同播放模式下各自的**开启条件与旁路时机**。

---

## 1. 全链路信号流图

```mermaid
flowchart TD
    FILE["本地音频文件 (FLAC / ALAC / MP3 / AAC / WAV / OGG / Opus)"]
    DEC["1. FFmpeg 解码器 (decoder_thread)<br/>输出: 交错 S32_LE @ src_rate"]
    RS["2. 蓝牙/AirPlay 重采样 (libswresample)<br/>仅 bt / airplay 启用<br/>输出: S32_LE 2ch @ 链路采样率"]
    SWVOL["3. FIFO 写入 + 软件音量<br/>输出: S32_LE 写入 1s g_eng.fifo"]
    TRK["4. Writer 增益级 (writer_thread)<br/>cal_gain_q20 与软件 track_gain_q20"]
    DSP["5. 外部 DSP 宿主 (dsp_host_process)<br/>SHM + SOCK_SEQPACKET -> musicos-dsp<br/>输出: S32_LE @ src_rate * ratio (1x/2x/4x)"]
    TAP["6. 可视化 Tap (MusicosTapShm) 与<br/>界面提示音混入 (audio_sfx_mix_route)"]

    UAC["USB DAC 采集 (uac_stream.c)<br/>S32_LE + -9 LUFS 外部余量"]
    BTSINK["蓝牙 A2DP 接收 (btsink/backend.c)<br/>S16_LE / S32_LE + -9 LUFS 外部余量"]
    MIX["7. 双源混音引擎 (mix.c)<br/>250ms 环缓 · ±5000ppm 漂移补偿 · Q20 推子"]

    BAL_ALSA["8a. 声道平衡/单声道 + 位深打包<br/>out_alsa.c (S16/S24/S32)"]
    BAL_AP["8b. 声道平衡/单声道 + S16_LE<br/>out_airplay.c (352 帧 SEQPACKET)"]
    BAL_EXT["8c. 声道平衡/单声道<br/>(独占 USB DAC / 蓝牙接收)"]

    BLUEALSA["BlueALSA 蓝牙发射 (SBC / LDAC)"]
    AIRPLAYD["musicos-airplayd (44.1 kHz ALAC)"]
    ALSA["ALSA hw:0,0 (CXD3778GF DMA)"]
    PEQ["9. CXD3778GF 硬件 5 段 PEQ<br/>44.1k / 48k 双族 tone RAM biquad"]
    DACVOL["10. CXD3778GF 硬件音量表<br/>0..120 raw 步进 + EQ 补偿 - 响度衰减"]
    JACK["3.5 mm SE / 4.4 mm BTL 耳机功放"]

    LOUD_BG["后台 BS.1770 响度扫描<br/>(loudness.c -> loudness.db)"]
    POLICY["音频策略求解器<br/>(audio_policy.c)"]

    FILE --> DEC
    DEC -->|"bt / airplay"| RS --> SWVOL
    DEC -->|"wired / sim"| SWVOL
    SWVOL --> TRK

    TRK -->|"独占播放 (!mix)"| DSP --> TAP
    TRK -->|"混音模式 (旁路 DSP)"| MIX

    UAC -->|"混音模式"| MIX
    BTSINK -->|"混音模式"| MIX
    UAC -->|"独占模式"| BAL_EXT --> ALSA
    BTSINK -->|"独占模式"| BAL_EXT

    MIX -->|"Tap + 提示音"| BAL_ALSA

    TAP -->|"有线 / sim"| BAL_ALSA --> ALSA
    TAP -->|"蓝牙发射"| BAL_ALSA --> BLUEALSA
    TAP -->|"AirPlay 发射"| BAL_AP --> AIRPLAYD

    ALSA --> PEQ --> DACVOL --> JACK

    LOUD_BG -->|"曲目 LUFS"| POLICY
    POLICY -->|"有线独占 (!mix): 硬件步进"| DACVOL
    POLICY -->|"bt / airplay / mix: Q20 软件乘数"| TRK
    POLICY -->|"混音外部源增益"| MIX
```

---

## 2. 逐节点上下游与输入输出说明

### 节点 1：FFmpeg 解码器（`daemon/audio/decoder.c`）
- **上游**：本地存储文件（通过 `media_decode_open()`）。
- **下游**：蓝牙/AirPlay 重采样器（`bt`/`airplay`），或直接进入 `fifo_push()`（`wired`/`sim`）。
- **输入 / 输出**：封装音频流 → 原生 `src_rate`、`src_channels` 的交错全幅 **`int32_t`（`S32_LE`）**（16-bit / 24-bit 音源左对齐填充到 32-bit，无额外缩放或抖动）。
- **开启时机**：所有本地曲库播放均启用。

### 节点 2：解码端重采样（`daemon/audio/decoder.c`）
- **上游**：FFmpeg 解码器。
- **下游**：`fifo_push()`。
- **输入 / 输出**：`(src_rate, src_channels)` 的 `S32_LE` → 立体声（`2 ch`）目标链路采样率的 `S32_LE`（AirPlay 固定 `44100 Hz`；蓝牙发射为协商好的 A2DP 编码采样率，默认 `48000 Hz`）。
- **开启时机**：**仅在 `bt_output || airplay_output` 时启用**；有线直出（`wired`）彻底旁路此节点，保证解码端零重采样。

### 节点 3：1 秒 PCM FIFO 与软件音量（`daemon/audio/decoder.c`）
- **上游**：解码器或解码端重采样器。
- **下游**：`writer_thread`。
- **输入 / 输出**：交错 `S32_LE`，缓存在 `g_eng.fifo`（容量 `1.0 s`，下限 `4096` 帧）。
- **软件音量开启时机**：`fifo_push()` 仅在 **`!hw`**（无硬件音量控制，如桌面模拟构建）时乘以 `volume / 120`。真机有线输出（硬件 DAC 表）、蓝牙发射（AVRCP）及 AirPlay（AirPlay 音量）下 `hw` 为真，PCM 以满幅无衰减进入 FIFO。
- **Gapless 无缝切歌账本**：当下一首与当前曲目规格一致时（蓝牙/AirPlay 因固定重采样速率始终可无缝衔接），`decoder_next_track()` 原地切换解码器，并记录可听边界 `boundary_target = stream_written + writer_inflight + (fifo_count + dsp_host_pending_in_frames()) * dsp_ratio`。

### 节点 4：BS.1770 响度测量与增益落点（`audio/loudness.c`、`audio/audio_policy.c`、`audio/writer.c`）
- **后台响度测量**：独立线程懒测量当前曲目及预取下一首的 BS.1770 综合响度（LUFS），缓存于 SQLite WAL（`loudness.db`）。支持按路由独立配置目标响度（**内置播放**、**USB DAC**、**蓝牙接收**：`关闭` / `-12` / `-14` / `-16 LUFS`），**仅衰减不提升**；外部实时流（USB DAC / 蓝牙接收）无曲目全长信息，按 `-9 LUFS` 估算基准衰减。
- **响度增益的精确落点（`audio_policy_resolve()` 双分支）**：
  - **有线独占 DAC（`hw_volume && !mix_open`）**：衰减量换算为硬件 DAC 步进（`0.5 dB/步`），直接从 **CXD3778GF 硬件音量表** 扣除（`dac_trim_steps = eq_trim - loudness_steps`）；此时 `writer_thread` 的 `track_gain_q20` 保持单位增益（`1 << 20`），DSP 与可视化 Tap 看到的是满幅未衰减的原始 PCM。
  - **蓝牙发射 / AirPlay 2 / 桌面主机 / 混音模式（`!hw_volume || mix_open`）**：没有独立的单源硬件 DAC 音量表，因此衰减换算为 Q20 定点乘数 `track_gain_q20`，在 **`writer_thread` 中、进入 DSP 之前** 对软件 PCM 施加。
  - **音量校准模式（`cal_active`）**：`cal_gain_q20` 在 `writer_thread` 施加校准微调，同时硬件 `dac_trim_steps` 强制清零。
- **上游**：`g_eng.fifo`。
- **下游**：独占模式下送入外部 DSP 宿主；混音模式下直接送入双源混音引擎。

### 节点 5：外部 DSP 处理级（`daemon/dsp/dsp_host.c`、`dsp_supervisor.c`）
- **上游**：Writer 增益级（`in_buf`，`S32_LE`，按 10 ms 块送入，速率为 `src_rate` 或蓝牙/AirPlay 协商速率）。
- **下游**：可视化 Tap 与界面提示音混入（`out`，`S32_LE`，速率为 `out_rate = src_rate * rate_ratio`）。
- **输入 / 输出细节**：
  - 跨进程数据面：通过无名 POSIX SHM + 锁步 `SOCK_SEQPACKET` 门铃传输，支持 `S32_LE`（强制基线）、`F32_LE`（宿主过滤 `NaN`/`±Inf` 并限幅到 `[-1.0, +1.0]`）或 `S16_LE`。
  - 采样率变换：所有支持路由均支持 `1x` 同速率处理；**整数倍升频（`2x` / `4x`，上限 `192 kHz`）仅在 `wired` / `sim` 路由开启**。
  - 固定块长适配：若插件声明按采样率要求的固定块长（如 44.1 kHz 下固定 `512` 帧），宿主通过 `pending_in` 累积并在 EOF 补零排空。
  - 32-bit 提升：有线通路只要有 DSP 效果激活，`audio.c` 会将 ALSA `hw:0,0` 自动提升为 `S32_LE`（即使源文件是 16-bit），避免低位截断失真。
  - 余量（Headroom）：每个效果可声明 `headroom_db`；若 `host_apply_headroom: true`，宿主在写入 SHM 前统一衰减，否则由插件内部自行控制余量。
- **开启条件（需全部满足）**：
  1. DSP 总开关开启且已选定健康、探测完成的 Provider；
  2. 处于独占本地播放（`!mix_output && !cal_active`）；
  3. 立体声流（`channels == 2`）；
  4. 至少有一个已启用的 Effect 同时支持当前 `route` 与输入 `sample_rate`。
- **故障看门狗与无缝回退**：任意单块超过 `50 ms` 看门狗超时、子进程崩溃（`POLLHUP`）或违反冻结契约，宿主立即废弃当前 SHM 会话（绝不再向旧 SHM 写入），平滑淡入切换至干声直通（`1x`）或保持输出采样率的 `libswresample` 普通重采样（`2x`/`4x`），保障不断音。

### 节点 6：可视化 Tap 与界面提示音混入（`audio/tap.c`、`audio/sfx.c`）
- **上游**：外部 DSP 输出（独占模式）或双源混音输出（混音模式）。
- **下游**：输出后端（`out_alsa` 或 `out_airplay`）。
- **输入 / 输出**：`S32_LE @ out_rate`（原速率原位深透传）。
- **位置考量**：放在 **DSP 之后**，既能确保 FFT / 示波器展示的是经过 DSP 后的实际听感频谱，也避免按键/滚动提示音被混响或升频算法二次处理。

### 节点 7：双源混音引擎（`daemon/audio/mix.c`）
- **上游**：本地源（`MIX_SRC_LOCAL`，经 `track_gain_q20`、旁路 DSP）+ 外部源（`MIX_SRC_EXTERNAL`：USB DAC 或蓝牙 A2DP Sink）。
- **下游**：可视化 Tap → 提示音混入 → `out_alsa`（`hw:0,0`）。
- **输入 / 输出**：每个源独立拥有 250 ms `S32_LE` 环形缓冲；各自通过 `libswresample` 统一重采样到会话固定速率（`audio.mix_rate`），并对外部时钟源启用 ±5000 ppm 漂移牵引（`swr_set_compensation`）；乘以各自 Q20 推子增益（外部源叠加 `-9 LUFS` 路由衰减）后 64-bit 饱和相加输出。
- **开启时机**：仅在开启「与机内播放混音」且 USB DAC 或蓝牙接收处于活跃会话时启动。

### 节点 8：声道平衡 / 单声道与输出打包（`out_alsa.c`、`out_airplay.c`、`uac_stream.c`、`btsink/backend.c`）
- **上游**：Tap / SFX 级（本地与混音），或独占外部流采集缓冲（USB DAC / 蓝牙接收）。
- **下游**：
  - `out_alsa.c` → ALSA `hw:0,0`（`S16_LE` / `S24_LE` / `S32_LE`）或 `bluealsa` PCM（`S16_LE`，蓝牙发射）；
  - `out_airplay.c` → `musicos-airplayd`（`S16_LE` 352 帧 `SOCK_SEQPACKET` → 44.1 kHz ALAC）。
- **声道处理**：在最终送入声卡/编码器前统一执行 `audio_channel_process_s32()` / `_s16()`，因此**单声道合并**与**左右平衡（`-10..+10`）**在有线、蓝牙发射、AirPlay、USB DAC、蓝牙接收与混音等全路由一致生效。

### 节点 9：CXD3778GF 硬件 5 段 PEQ（`cxd3778gf_tone_apply.ko`、`daemon/eq/`）
- **上游**：ALSA `hw:0,0` PCM DMA。
- **下游**：CXD3778GF 硬件 DAC 主音量表。
- **开启时机**：所有最终走 `hw:0,0` 的路由均生效（**有线本地播放**、**USB DAC**、**蓝牙接收**、**混音模式**）；**蓝牙发射**与**AirPlay 发射**不经过本机 DAC，自动旁路。
- **时钟族联动**：`audio_notify_output_rate(spec.rate)` 自动按最终输出采样率在 **44.1 kHz 族（44.1/88.2/176.4）** 与 **48 kHz 族（48/96/192）** 系数表之间切换，DSP 升频后的速率同样会自动联动。

### 节点 10：CXD3778GF 硬件音量表与耳机功放（`out_alsa.c`）
- **上游**：CXD3778GF 硬件 PEQ。
- **下游**：物理 **4.4 mm BTL** 或 **3.5 mm SE** 耳机接口（双口同插时 4.4 mm 优先，独立记忆高低增益）。
- **音量与补偿合成公式**：
  - 实际 DAC raw 步进 = `clamp(用户音量 + EQ 前级补偿步进 - 响度衰减步进, 0, 120)`（每步 `0.5 dB`，加载自 `ovt.bin`），`Master` 同步映射为 `0..100%` 控制静音开关。
  - 正向 `eq_comp_steps` 补偿 PEQ 硬件数字衰减，负向 `loudness_steps` 在硬件级完成响度均衡，零软件位深折损。

---

## 3. 全模式 × 节点开启/旁路总览表

| 处理节点 | 有线本地 (`hw:0,0`) | 蓝牙发射 (A2DP TX) | AirPlay 2 发射 | USB DAC (独占) | 蓝牙接收 (独占) | 混音模式 (本地+外部) | 音量校准 |
|---|---|---|---|---|---|---|---|
| **解码端重采样** | 旁路 | **开启**（编码速率） | **开启**（`44.1 kHz`） | 不适用 | 不适用 | 旁路（本地源） | 旁路 |
| **响度均衡衰减** | **硬件 DAC 步进** | **软件 Q20**（DSP 前） | **软件 Q20**（DSP 前） | **软件 Q20**（`-9 LUFS`） | **软件 Q20**（`-9 LUFS`） | **软件 Q20**（分源） | 旁路 |
| **外部 DSP（1x）** | **开启** | **开启**（若支持 `bt`） | **开启**（若支持 `airplay`） | 旁路 | 旁路 | 旁路 | 旁路 |
| **外部 DSP（2x/4x 升频）** | **开启**（≤ 192 kHz） | 旁路 | 旁路 | 旁路 | 旁路 | 旁路 | 旁路 |
| **32-bit 位深提升** | **开启**（DSP 激活时） | 否（`16-bit`） | 否（`16-bit`） | UAC 原生位深 | 否（`16-bit`） | 混音会话位深 | 原生位深 |
| **可视化 Tap & 提示音** | **DSP 之后** | **DSP 之后** | **DSP 之后** | UAC 内采集 | Sink 内采集 | **混音之后** | 仅 Tap |
| **左右平衡 / 单声道** | **开启**（`out_alsa`） | **开启**（`out_alsa`） | **开启**（`out_airplay`） | **开启**（`uac_stream`） | **开启**（`btsink`） | **开启**（`out_alsa`） | 旁路 |
| **硬件 5 段 PEQ** | **开启** | 旁路 | 旁路 | **开启** | **开启** | **开启** | 旁路 |
| **硬件 DAC 音量表** | **开启** | 旁路（AVRCP） | 旁路（AirPlay 音量） | **开启** | **开启**（AVRCP 同步） | **开启** | 原始步进直写 |

> 如需编写接入「节点 5」的外部 DSP 音效插件，请继续阅读[开发 DSP 音效插件](custom-dsp.md)。
