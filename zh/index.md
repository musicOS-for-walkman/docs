# musicOS

面向 **Sony NW-ZX300A** 与 **NW-WM1A** Walkman 播放器的开源 Linux 音频系统。

<figure class="hero-photo">
  <picture>
    <source srcset="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.webp" type="image/webp" />
    <img src="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.jpg" alt="运行 musicOS 的 Sony NW-WM1A（左）与 NW-ZX300A（右）" width="2560" height="1440" />
  </picture>
  <figcaption>运行 musicOS 的 Sony NW-WM1A（左）与 NW-ZX300A（右）。</figcaption>
</figure>

> 想先体验界面？直接打开 <a href="/demo/?lang=zh" target="_blank" rel="external">WebAssembly 浏览器在线体验</a> · 准备上机折腾可从[首次安装指南](guide/first-installation.md)开始，完整文档请见左侧导航栏。

## 为什么要做 musicOS

最开始我也尝试过在索尼原生固件上补功能，但封闭的用户态始终卡住很多真正想要的东西：比如双源混音、低延迟的 USB DAC，以及把曲库交给 AI 工具来检索和管理，在原厂固件里都很难落地。

与其反复和黑盒固件较劲，不如保留索尼原厂的 Linux 内核与硬件音频驱动，从头给自己写一套完全掌控的播放器系统——用最自由的方式定义每天听歌、交互和连接设备的体验。

## 实机截图

<div class="gallery-grid">
  <figure>
    <img src="/images/home-compact.png" alt="musicOS 默认触屏主页" />
    <figcaption>默认触屏界面</figcaption>
  </figure>
  <figure>
    <img src="/images/classic-main.png" alt="可热切换的 Classic 转盘界面" />
    <figcaption>Classic 转盘前端</figcaption>
  </figure>
  <figure>
    <img src="/images/eq-pro.png" alt="硬件 5 段参数均衡器" />
    <figcaption>硬件 5 段参数 EQ</figcaption>
  </figure>
  <figure>
    <img src="/images/usbdac-streaming.png" alt="低延迟 USB DAC 与实时波形" />
    <figcaption>USB DAC 与实时波形</figcaption>
  </figure>
</div>

## 主要功能

- **无侵入双启动**：不动原厂固件分区，开机菜单自由切换 musicOS A/B 槽位、索尼原版 Walkman 系统与独立 U 盘模式。
- **原生音频与混音**：3.5 mm / 4.4 mm 平衡口无缝高解析播放、硬件 5 段参数 EQ、响度均衡、低延迟 USB DAC，以及本地播放与外部音频源的同步混音。
- **可热切换的前端架构**：无头音频守护进程 `musicosd` 负责全部播放与硬件控制，前台 UI 可在不中断播放的前提下热切换——自带触屏主界面与复古转盘界面，也提供 MIT 许可的 C SDK 方便自制 UI。
- **无线连接与 AI 管理**：双向蓝牙音频、Wi-Fi、SSH、AirPlay 2 投送，并内置 Web 管理台、REST API 与原生 MCP 服务，可直接用 AI Agent 检索、整理和控制曲库。

## 当前状态与安全提示

::: warning 重度开发中
musicOS 目前处于持续迭代阶段，仍可能存在 bug 与未完善细节；IPC/RPC 协议、SDK API、Web/MCP 接口及配置结构均可能发生不兼容调整。
:::

::: danger 刷机前请先备份
刷写任何分区前，请务必先完成[全机备份](backup-recovery/backup.md)。`pro_info`、`nvram`、`nvp`、`seccfg`、`boot0` 均为单机唯一分区，不可跨机恢复。
:::

## 快速入口

- [首次安装指南](guide/first-installation.md) — 从原厂机器到首次启动 musicOS 的完整流程
- [设备与功能支持矩阵](overview/device-support.md) — NW-ZX300A 与 NW-WM1A 实测支持状态
- [全机备份与救砖](backup-recovery/backup.md) — 分区备份校验与多通道恢复方案
- [系统架构与自制 UI](musicos/architecture-ipc.md) — 前后端拆分、控制面协议与自定义前端开发
