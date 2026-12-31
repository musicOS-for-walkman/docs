# 音频路由与信号链架构

本文完整说明 `musicosd` 内部的音频路由与信号处理链路：明确采样率术语、典型播放场景、每一个节点的**上下游关系**与**输入/输出 PCM 格式**，以及不同模式下的**开启条件与旁路时机**。

---

## 1. 采样率术语约定

在不同输出路由下，采样率可能在多个阶段发生变化。本文严格区分四个概念：

| 概念 | 含义 | 内部对应字段 / 变量 |
|---|---|---|
| **Source rate（音源采样率）** | 媒体文件解码出的原始采样率 | `g_eng.src_rate` |
| **DSP input rate（DSP 输入采样率）** | 实际送入 `dsp_host_process()` 的 PCM 采样率 | `writer_thread` 中的 `src_rate`（`bt`/`airplay` 为链路采样率 `g_eng.rate`，`wired`/`sim` 为 `g_eng.src_rate`） |
| **DSP output rate（DSP 输出采样率）** | DSP 插件处理输出的采样率（`DSP input rate * dsp_ratio`） | `spec.rate` / `g_eng.rate` |
| **Sink rate（输出后端采样率）** | 输出后端（`hw:0,0`、BlueALSA、`musicos-airplayd` 或 SDL）实际打开的采样率 | `ops->open(&spec)` 协商后的 `spec.rate` |

典型示例：
- **有线 4x 升频（假想外部升频插件）**：`44.1 kHz`（音源）→ `44.1 kHz`（DSP 输入）→ `176.4 kHz`（DSP 输出）→ `176.4 kHz`（ALSA `hw:0,0` Sink）。
- **AirPlay 播放 96 kHz 曲目并开启 1x DSP**：`96 kHz`（音源）→ `44.1 kHz`（解码端重采样 → DSP 输入）→ `44.1 kHz`（DSP 输出）→ `44.1 kHz`（AirPlay Sink）。

---

## 2. 典型播放场景简图

在阅读逐节点规格前，以下 4 条精简路径展示了软件处理、硬件处理、重采样与输出路由的协作关系：

**A. 原生有线播放（系统内置）** — 44.1 kHz / 16-bit FLAC，关闭软件 DSP，开启硬件 5 段 PEQ，声道居中、单声道关：
```mermaid
flowchart LR
    A1["44.1 kHz / 16-bit FLAC"] --> A2["原生 S16_LE PCM（未修改）"] --> A3["ALSA hw:0,0"] --> A4["CXD3778GF 硬件 PEQ"] --> A5["硬件 DAC 音量表"] --> A6["耳机接口"]
```

**B. 有线播放 + 软件 DSP + 硬件 PEQ（系统内置）** — 44.1 kHz / 16-bit FLAC，开启内置 Stereo Reverb：
```mermaid
flowchart LR
    B1["44.1 kHz / 16-bit FLAC"] --> B2["S32_LE PCM @ 44.1 kHz"] --> B3["musicos-dsp-reverb (1x)"] --> B4["ALSA hw:0,0 (提升至 S32_LE)"] --> B5["CXD3778GF 硬件 PEQ"] --> B6["硬件 DAC 音量表"] --> B7["耳机接口"]
```

**C. 无线投送 + 兼容的 1x DSP（系统内置）** — 96 kHz FLAC 经 AirPlay 2 投送并开启 Stereo Reverb：
```mermaid
flowchart LR
    C1["96 kHz FLAC"] --> C2["解码端重采样 (44.1 kHz)"] --> C3["软件响度 Q20"] --> C4["musicos-dsp-reverb (1x @ 44.1 kHz)"] --> C5["S16_LE + 平衡/单声道"] --> C6["musicos-airplayd (ALAC)"]
```

**D. 有线升频 DSP（通用 / 第三方插件示例，基础镜像不含此插件）** — 44.1 kHz FLAC 接入外部 4x 升频插件：
```mermaid
flowchart LR
    D1["44.1 kHz FLAC"] --> D2["S32_LE @ 44.1 kHz"] --> D3["外部 4x 升频 DSP 插件"] --> D4["S32_LE @ 176.4 kHz"] --> D5["ALSA hw:0,0 (176.4 kHz)"] --> D6["CXD3778GF (44.1k 族 PEQ + DAC 音量)"]
```

---

## 3. 全链路信号流图

```mermaid
flowchart TD
    FILE["本地音频文件 (FLAC / ALAC / MP3 / AAC / WAV / OGG / Opus)"]
    DEC["1. FFmpeg 解码器 (decoder_thread)<br/>输出: 交错 S32_LE @ source rate"]
    RS["2. 蓝牙/AirPlay 重采样 (libswresample)<br/>仅 bt / airplay 启用<br/>输出: S32_LE 2ch @ 链路采样率"]
    SWVOL["3. FIFO 写入 + 软件音量 (仅 !hw)<br/>输出: S32_LE 写入 1s g_eng.fifo"]
    TRK["4. Writer 增益级 (writer_thread)<br/>cal_gain_q20 与软件 track_gain_q20"]
    DSP["5. 外部 DSP 宿主 (dsp_host_process)<br/>SHM + SOCK_SEQPACKET -> musicos-dsp<br/>输出: S32_LE @ DSP output rate (1x/2x/4x)"]
    TAP["6a. 可视化 Tap (push_ring -> MusicosTapShm)<br/>仅含 post-DSP 音乐 PCM"]
    SFX["6b. 界面提示音混入 (audio_sfx_mix_route)"]

    UAC["USB DAC 采集 (uac_stream.c)<br/>S32_LE + -9 LUFS 外部余量"]
    BTSINK["蓝牙 A2DP 接收 (btsink/backend.c)<br/>S16_LE / S32_LE + -9 LUFS 外部余量"]
    MIX["7. 双源混音引擎 (mix.c)<br/>250ms 环缓 · ±5000ppm 漂移补偿 · Q20 推子"]

    BAL_ALSA["8a. 声道平衡/单声道 + 打包 (out_alsa.c)<br/>有线: S16/S24/S32 · 蓝牙: S16_LE"]
    BAL_AP["8b. 声道平衡/单声道 + S16_LE (out_airplay.c)<br/>352 帧 SEQPACKET @ 44.1 kHz"]
    BAL_SDL["8c. 声道平衡/单声道 + S32 (out_sdl.c)<br/>仅桌面模拟器"]
    BAL_EXT["8d. 声道平衡/单声道 (独占 USB DAC / 蓝牙接收)"]

    BLUEALSA["BlueALSA 蓝牙发射 (SBC / LDAC)"]
    AIRPLAYD["musicos-airplayd (44.1 kHz ALAC)"]
    SDL["SDL3 AudioStream (主机音频系统)"]
    ALSA["ALSA hw:0,0 (CXD3778GF DMA)"]
    PEQ["9. CXD3778GF 硬件 5 段 PEQ<br/>44.1k / 48k 双族 tone RAM biquad"]
    DACVOL["10. CXD3778GF 硬件 DAC 音量表<br/>0..120 raw 步进 + EQ 补偿 - 响度步进"]
    JACK["3.5 mm SE / 4.4 mm BTL 耳机功放"]

    LOUD_BG["后台 BS.1770 响度扫描<br/>(loudness.c -> loudness.db)"]
    POLICY["音频策略求解器<br/>(audio_policy.c)"]

    FILE --> DEC
    DEC -->|"bt / airplay"| RS --> SWVOL
    DEC -->|"wired / sim"| SWVOL
    SWVOL --> TRK

    TRK -->|"独占播放 (!mix)"| DSP --> TAP --> SFX
    TRK -->|"混音模式 (旁路 DSP)"| MIX

    UAC -->|"混音模式"| MIX
    BTSINK -->|"混音模式"| MIX
    UAC -->|"独占模式"| BAL_EXT --> ALSA
    BTSINK -->|"独占模式"| BAL_EXT

    MIX -->|"Tap -> 提示音"| BAL_ALSA

    SFX -->|"有线耳机 (真机)"| BAL_ALSA --> ALSA
    SFX -->|"蓝牙发射"| BAL_ALSA --> BLUEALSA
    SFX -->|"AirPlay 发射"| BAL_AP --> AIRPLAYD
    SFX -->|"桌面模拟器"| BAL_SDL --> SDL

    ALSA --> PEQ --> DACVOL --> JACK

    LOUD_BG -->|"曲目 LUFS"| POLICY
    POLICY -->|"有线独占 (!mix): 硬件步进"| DACVOL
    POLICY -->|"bt / airplay / sim / mix: Q20 软件乘数"| TRK
    POLICY -->|"混音外部源增益"| MIX
```

---

## 4. 逐节点上下游与输入输出说明

### 节点 1：FFmpeg 解码器（`daemon/audio/decoder.c`）
- **上游**：本地存储文件（通过 `media_decode_open()`）。
- **下游**：解码端 `libswresample`（`bt`/`airplay`）或 `fifo_push()`（`wired`/`sim`）。
- **输入 / 输出**：封装音频流 → 原生 **Source rate**（`g_eng.src_rate`）与 `g_eng.src_channels` 的交错全幅 **`int32_t`（`S32_LE`）**（16-bit / 24-bit 音源左对齐填充至 32-bit，无额外缩放或抖动）。
- **开启时机**：所有本地播放模式均启用。

### 节点 2：解码端重采样（`daemon/audio/decoder.c`）
- **上游**：FFmpeg 解码器。
- **下游**：`fifo_push()`。
- **输入 / 输出**：`(Source rate, src_channels)` 的 `S32_LE` → 立体声（`2 ch`）目标无线链路采样率的 `S32_LE`（AirPlay 固定 `44100 Hz`；蓝牙发射为协商好的 A2DP 编码速率，默认 `48000 Hz`）。
- **开启时机**：**仅在 `bt_output || airplay_output` 时启用**；有线（`wired`）与桌面模拟（`sim`）彻底旁路。

### 节点 3：1 秒 PCM FIFO 与软件音量（`daemon/audio/decoder.c`）
- **上游**：解码器或蓝牙/AirPlay 重采样器。
- **下游**：`writer_thread`。
- **输入 / 输出**：交错 `S32_LE`，缓存在 `g_eng.fifo`（容量 `1.0 s @ DSP input rate`，下限 `4096` 帧）。
- **软件音量开启时机**：`fifo_push()` 仅在 **`!hw`**（无硬件音量后端，如桌面 SDL 构建）时乘以 `volume / 120`。真机有线（硬件 DAC 表）、蓝牙发射（AVRCP）与 AirPlay 下 `hw` 为真，PCM 以满幅无衰减进入 FIFO。
- **Gapless 无缝切歌帧账本**：
  - `g_eng.stream_written` 与 `g_eng.writer_inflight` 均以 **DSP output / Sink 采样率帧** 计；
  - `g_eng.fifo_count` 与 `dsp_host_pending_in_frames()` 均以 **DSP input 采样率帧** 计；
  - 同规格无缝切歌时，`decoder_next_track()` 将输入侧剩余帧折算为输出侧帧后再累加：
    ```text
    boundary_target (输出帧) = stream_written (输出帧)
                             + writer_inflight (输出帧)
                             + (fifo_count (输入帧) + dsp_host_pending_in_frames (输入帧)) * dsp_ratio
    ```
  - `commit_boundary_locked()` 用统一输出帧单位的 `audible = stream_written - out_delay_frames()` 与 `boundary_target` 对比，其中 `out_delay_frames() = ops->delay_frames() + dsp_host_provider_latency_frames()`。

### 节点 4：BS.1770 响度测量与增益落点（`audio/loudness.c`、`audio/audio_policy.c`、`audio/writer.c`）
- **后台测量**：SQLite WAL 后台线程（`loudness.db`）懒测量当前与下一首曲目的 BS.1770 综合响度（LUFS）。按路由独立配置目标响度（**内置播放**、**USB DAC**、**蓝牙接收**：`关闭` / `-12` / `-14` / `-16 LUFS`），**仅衰减不提升**；外部实时输入（USB DAC / 蓝牙接收）按 `-9 LUFS` 基准估算。
- **双分支增益归属（`audio_policy_resolve()`）**：
  - **有线独占 DAC（`hw_volume && !mix_open`）**：衰减换算为硬件步进（`0.5 dB/步`），直接写入 **CXD3778GF 硬件音量表**（`dac_trim_steps = eq_trim - loudness_steps`）；`writer_thread` 的 `track_gain_q20` 保持单位增益（`1 << 20`），进入 DSP 和 Tap 前的 PCM 保持原样。
  - **蓝牙发射 / AirPlay 2 / 桌面模拟 / 混音模式（`!hw_volume || mix_open`）**：衰减换算为 Q20 定点乘数 `track_gain_q20`，在 **`writer_thread` 进入 DSP 之前**（或 `mix_feed()` 之前）施加到软件 PCM。
  - **音量校准模式（`cal_active`）**：`cal_gain_q20` 在 `writer_thread` 施加校准增益，硬件 `dac_trim_steps` 强制清零。
- **上游 / 下游**：`g_eng.fifo` → 外部 DSP 宿主（独占）或双源混音引擎（混音），输入输出均为 `S32_LE @ DSP input rate`。

### 节点 5：外部 DSP 处理级（`daemon/dsp/dsp_host.c`、`dsp_supervisor.c`）
- **上游**：Writer 增益级（`in_buf`，`S32_LE`，按约 10 ms 块送入，速率为 **DSP input rate**）。
- **下游**：可视化 Tap（`out`，`S32_LE`，速率为 **DSP output rate** = `DSP input rate * dsp_ratio`）。
- **生命周期与异步预热**：
  - `dsp_supervisor.c` 异步拉起并探测插件，`writer_thread` 绝不执行 `posix_spawn`、JSON 解析或磁盘 I/O；若开播时插件仍在冷启动，`writer_thread` 先直通/回退播放，就绪后再平滑挂载新 SHM 会话。
  - 当实时 `dsp.set_config` 改动会改变冻结契约（如开关升频效果）时，插件返回 `"needs_reopen": true`，由 `dsp_supervisor` 在当前可听位置重开音频流与新会话。
- **格式、块长、余量与 32-bit 提升**：
  - 跨进程数据面通过无名 POSIX SHM + 锁步 `SOCK_SEQPACKET` 传输，支持 `S32_LE`（强制基线）、`F32_LE`（宿主过滤 `NaN`/`±Inf` 并限幅）或 `S16_LE`。
  - 整数倍升频（`2x` / `4x`，`<= 192 kHz`）**仅限 `wired` 与 `sim`**；`bt` 与 `airplay` 下 `dsp_ratio` 恒为 `1`。
  - 固定块长算法由 `dsp_host.c` 通过 `pending_in` 累积到精确 `fixed_block_frames` 再派发（EOF 补零排空）。
  - 32-bit 提升：有线通路只要有 DSP 效果激活，`audio.c` 会请求 32-bit ALSA 输出（若特定采样率下硬件拒绝 `S32_LE`，`out_alsa.c` 仍会通过 `pick_format` / `force16` 安全回退）。
  - 余量：若启用效果声明 `host_apply_headroom: true`，宿主在写入 SHM 前按 `headroom_db` 衰减，否则由插件内部控制。
- **常规旁路 vs 紧急故障回退**：
  - **常规旁路**：总开关关闭、无效果支持当前路由/采样率、非立体声流或处于混音/校准模式时，正常跳过 DSP。
  - **紧急故障回退**：单块超过 `50 ms` 看门狗超时、插件崩溃（`POLLHUP`）或违反冻结契约时，立即**废弃当前 SHM 会话**（绝不再复用），切入干声直通（`1x`）或保持输出采样率的 `libswresample` 普通重采样（`2x`/`4x`，极端情况零阶保持兜底）。
  - **干湿交叉淡化**：约 10 ms 线性淡化（`apply_1x_xfade()`）**仅在 `1x` 切换时执行**（`rate_ratio == 1`）；升频回退优先保证**播放连续、安全不卡死**，不承诺切换瞬间完全不可闻。

### 节点 6：可视化 Tap 与界面提示音（`audio/tap.c`、`audio/sfx.c`）
- **`writer_thread` 内的精确顺序**（见 `daemon/audio/writer.c`）：
  1. **`push_ring()`（`MusicosTapShm`）** 紧接在 **`dsp_host_process()` 之后**（混音模式下位于 `mix.c` 求和之后）。
  2. **`audio_sfx_mix_route()`** 在 **`push_ring()` 之后**、输出打包之前混入点击/滚动提示音。
- **可视化实际反映的信号**：频谱、示波器与磁带电平表反映的是 **post-DSP 音乐 PCM**，**不包含**：
  - 界面提示音（位于 Tap 之后混入）；
  - 声道平衡与单声道合并（位于下游输出后端执行）；
  - CXD3778GF 硬件 5 段 PEQ（位于 `hw:0,0` 下游的 DAC 内部，因此调节硬件 PEQ 不会改变可视化频谱）；
  - CXD3778GF 硬件音量与有线硬件响度步进（位于 DAC 音量表末端）。

### 节点 7：双源混音引擎（`daemon/audio/mix.c`）
- **上游**：本地源（`MIX_SRC_LOCAL`，经 `track_gain_q20`、旁路 DSP）+ 外部源（`MIX_SRC_EXTERNAL`：USB DAC 或蓝牙 A2DP Sink）。
- **下游**：可视化 Tap → 提示音混入 → `out_alsa`（真机 `hw:0,0`，桌面构建为 `out_sdl`）。
- **处理**：每路源独立拥有 250 ms `S32_LE` 环缓、按源 `libswresample` 转换至固定会话速率（`audio.mix_rate`）、外部时钟 ±5000 ppm 漂移补偿（`swr_set_compensation`）、Q20 推子（外部源叠加 `-9 LUFS` 路由衰减）以及 64-bit 饱和求和。
- **开启时机**：仅在开启「与机内播放混音」且 USB DAC 或蓝牙接收处于活跃会话时启动。

### 节点 8：声道平衡 / 单声道与输出后端（`out_alsa.c`、`out_airplay.c`、`out_sdl.c`、`uac_stream.c`、`btsink/backend.c`）
- **上游**：提示音混入后的 `S32_LE` 流（本地与混音），或独占外部流采集缓冲（`uac_stream.c` / `btsink/backend.c`）。
- **声道处理**：在送入输出后端前统一执行 `audio_channel_process_s32()` / `_s16()`，使**单声道合并**与**左右平衡（`-10..+10`）**在全路由一致生效。
- **各后端输出与格式回退**：
  - **`out_alsa.c`（真机有线 / BlueALSA）**：将 `S32_LE` 打包为协商后的 `S16_LE`、`S24_LE` 或 `S32_LE`（有线按源位深或 DSP 32-bit 提升协商，支持 `pick_format` / `force16` 降级回退；BlueALSA 固定 `S16_LE`）。
  - **`out_airplay.c`（AirPlay 2）**：打包为 `44.1 kHz S16_LE`、352 帧 `SOCK_SEQPACKET` 发往 `musicos-airplayd`（ALAC）。
  - **`out_sdl.c`（桌面模拟器）**：直接以 `S32` 写入 `SDL_AudioStream`（主机 PulseAudio / PipeWire / CoreAudio），不经过 ALSA `hw:0,0` 或索尼硬件音频控制。
  - **独占 `uac_stream.c` / `btsink/backend.c`**：在写入 `hw:0,0` 前直接施加 `-9 LUFS` 外部响度衰减与声道平衡/单声道。

### 节点 9：CXD3778GF 硬件 5 段 PEQ（`cxd3778gf_tone_apply.ko`、`daemon/eq/`）
- **上游 / 下游**：ALSA `hw:0,0` DMA → CXD3778GF 硬件 DAC 主音量表。
- **开启时机**：所有经过 `hw:0,0` 的通路均生效（**有线本地**、**独占 USB DAC**、**独占蓝牙接收**、**混音模式**）；**蓝牙发射**、**AirPlay 2** 与**桌面模拟器**自动不生效。
- **时钟族联动**：`audio_notify_output_rate(spec.rate)` 跟随最终 **Sink rate** 自动切换 `44.1 kHz` 族（`44.1 / 88.2 / 176.4`）与 `48 kHz` 族（`48 / 96 / 192`）系数表，包括 DSP 升频后的速率。

### 节点 10：CXD3778GF 硬件音量表与耳机功放（`out_alsa.c`）
- **上游 / 下游**：CXD3778GF 硬件 PEQ → 物理 **4.4 mm BTL** 或 **3.5 mm SE** 耳机口（双口同插时 4.4 mm 优先，独立记忆高低增益）。
- **合成公式**：实际 DAC raw 步进 = `clamp(用户音量 + EQ 补偿步进 - 响度步进, 0, 120)`（`0.5 dB/步`，加载自 `ovt.bin`），`Master` 映射为 `0..100%` 控制静音状态。

---

## 5. 全模式 × 节点开启/旁路总览表

| 处理节点 | 有线本地 (`hw:0,0`) | 蓝牙发射 (A2DP TX) | AirPlay 2 发射 | 桌面模拟 (SDL) | USB DAC (独占) | 蓝牙接收 (独占) | 混音模式 (本地+外部) | 音量校准 |
|---|---|---|---|---|---|---|---|---|
| **解码端重采样** | 旁路 | **开启**（编码速率） | **开启**（`44.1 kHz`） | 旁路 | 不适用 | 不适用 | 旁路（本地源） | 旁路 |
| **响度均衡衰减** | **硬件 DAC 步进** | **软件 Q20**（DSP 前） | **软件 Q20**（DSP 前） | **软件 Q20**（DSP 前） | **软件 Q20**（`-9 LUFS`） | **软件 Q20**（`-9 LUFS`） | **软件 Q20**（分源） | 旁路 |
| **外部 DSP（1x）** | **开启** | **开启**（若支持 `bt`） | **开启**（若支持 `airplay`） | **开启**（若支持 `sim`） | 旁路 | 旁路 | 旁路 | 旁路 |
| **外部 DSP（2x/4x）** | **开启**（`<= 192 kHz`） | 旁路 | 旁路 | **开启**（`<= 192 kHz`） | 旁路 | 旁路 | 旁路 | 旁路 |
| **32-bit 位深提升** | **请求提升**（不支持则回退） | 否（`16-bit`） | 否（`16-bit`） | 原生 `S32`（SDL） | UAC 原生位深 | 否（`16-bit`） | 混音会话位深 | 原生位深 |
| **可视化 Tap** | **DSP 后、提示音前** | **DSP 后、提示音前** | **DSP 后、提示音前** | **DSP 后、提示音前** | UAC 内采集 | Sink 内采集 | **混音后、提示音前** | 开启 |
| **界面提示音混入** | **Tap 之后** | **Tap 之后** | **Tap 之后** | **Tap 之后** | 不适用 | 不适用 | **Tap 之后** | 不适用 |
| **左右平衡 / 单声道** | **开启**（`out_alsa`） | **开启**（`out_alsa`） | **开启**（`out_airplay`） | **开启**（`out_sdl`） | **开启**（`uac_stream`） | **开启**（`btsink`） | **开启**（`out_alsa`） | 旁路 |
| **硬件 5 段 PEQ** | **开启** | 旁路 | 旁路 | 不适用 | **开启** | **开启** | **开启** | 旁路 |
| **硬件 DAC 音量表** | **开启** | 旁路（AVRCP） | 旁路（AirPlay） | 不适用（软件音量） | **开启** | **开启**（AVRCP） | **开启** | 原始步进直写 |

> 如需编写接入「节点 5」的外部 DSP 音效插件，请继续阅读[开发 DSP 音效插件](custom-dsp.md)。
