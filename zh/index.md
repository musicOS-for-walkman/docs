# Walkman Linux / musicOS 文档

面向 Sony MT8590 系列 Walkman（**NW-ZX300A**、**NW-WM1A**）的硬件研究、备份救砖、双启动与开源系统文档。

<figure class="hero-photo">
  <picture>
    <source srcset="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.webp" type="image/webp" />
    <img src="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.jpg" alt="运行 musicOS 的 Sony NW-WM1A（左）与 NW-ZX300A（右）" width="2560" height="1440" />
  </picture>
  <figcaption>运行 musicOS 的 Sony NW-WM1A（左）与 NW-ZX300A（右）。</figcaption>
</figure>

> 想先体验界面？直接打开 <a href="/demo/?lang=zh" target="_blank" rel="external">WebAssembly 浏览器在线体验</a>。

::: warning 重度开发中
musicOS 目前处于重度开发阶段，可能存在较多 bug，部分功能仍在持续完善中；IPC/RPC 协议、SDK API、Web/MCP 接口与配置结构均可能频繁变动且不保证向后兼容。
:::

::: danger 先备份再动手
刷写任何分区前，先完成[完整备份](backup-recovery/backup.md)。每台设备的 `pro_info`、`nvram`、`nvp`、`seccfg` 与 `boot0` 均不可跨机通用。
:::

## 导航

### 1. 总览与支持状态
- [项目简介与架构](overview/index.md) — musicOS 是什么、不是什么，以及四层系统边界
- [设备与功能支持矩阵](overview/device-support.md) — ZX300A / WM1A 逐项能力实测状态
- [常见问题与许可边界](overview/faq.md) — 常见误区、风险边界与开源许可说明

### 2. 使用指南（User Guide）
- [首次安装指南](guide/first-installation.md) — 从零上手到首次启动 musicOS 的完整线性流程
- [曲库与播放](guide/music-library-playback.md) — 导歌路径、主页交互、硬件 5 段 PEQ 与 Classic 前端
- [蓝牙配对与收发](guide/bluetooth-pairing.md) — 耳机配对、LDAC 编码设置与蓝牙接收模式
- [Wi-Fi 与无线 SSH](guide/wifi-ssh.md) — 2.4 GHz Wi-Fi 连接与公钥无线 SSH
- [AirPlay 投送](guide/airplay.md) — 投送本地曲库至 HomePod 与 AirPlay 2 扬声器
- [USB 声卡与大容量存储](guide/usb-dac-ums.md) — USB DAC 延迟与波形、运行时 UMS 与 `bootui` 独立 UMS
- [Web 管理台与 MCP](guide/web-ui-mcp.md) — 浏览器配对、局域网/SSH 隧道访问与 Agent 令牌
- [电源与电池](guide/power-battery.md) — 熄屏盲操、空闲关机与双层低电量保护
- [常见问题排查](guide/troubleshooting.md) — 启动、USB、Wi-Fi、AirPlay 速查表与日志收集

### 3. 前置准备（Mod 指南）
- [主机环境与工具](modding/host-setup.md) — ADB、MediaTek 刷机工具与 Linux udev 规则
- [激活 Root ADB](modding/enable-adb.md) — 原厂 ADB 开关机制与机型差异
- [原厂固件与 UPG 通道](modding/stock-firmware.md) — 官方更新机制、CFW 回退顺序与 `scsitool`

### 4. 备份与救砖
- [全机备份与校验](backup-recovery/backup.md) — 抓取分区、补全 EBR 空隙与校验镜像
- [变砖分级与恢复](backup-recovery/recovery.md) — ADB、Preloader、BROM 与官方更新四条恢复通道

### 5. 引导与双启动
- [p8 initramfs 引导层](bootloader/index.md) — 双系统原理、WDT 救援保护与镜像构建
- [bootui 启动菜单与 UMS 模式](bootloader/bootui.md) — 槽位切换、日志查看与独立 USB 大容量存储

### 6. musicOS
- [构建、刷槽与回滚](musicos/install.md) — Buildroot A/B 镜像编译、安装与快速回退
- [播放、前端与硬件音频](musicos/playback-audio.md) — 双前端切换、原生音频直出、5 段硬件 EQ 与双源混音
- [连接与网络服务](musicos/connectivity.md) — USB DAC / UMS、蓝牙收发、Wi-Fi、SSH、WebUI/MCP 与 AirPlay
- [电源管理与存储布局](musicos/power-storage.md) — 熄屏降频、休眠、低电量保护与 p27/p29/SD 分层
- [系统架构与前后端通信](musicos/architecture-ipc.md) — 进程与库分层框图、控制面协议 v2 与共享内存数据面
- [自制 UI 前端指南](musicos/custom-ui.md) — SDK/平台层接入、真机必答契约与热切换注册

### 7. 硬件参考百科
- [SoC、启动链与机型对比](hardware/platform-and-bootchain.md) — MT8590 平台实测与 ZX300A / WM1A 差异
- [分区表、EBR 空隙与开机 Logo](hardware/partitions.md) — 29 个分区偏移、隐藏分区表与 `logo` 容器格式
- [硬件子系统与内核约束](hardware/subsystems.md) — CXD3778GF、DSEE 实证、显示输入、CONSYS 与 3.10 内核边界
