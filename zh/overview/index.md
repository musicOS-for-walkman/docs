# 项目简介与架构

## 先说清一个前提：它不是 Android

NW-ZX300A / NW-WM1A 搭载的是 **Sony Linux（代号 `BBDMP2_linux`）**，不是 Android：

- 系统里没有 `zygote`、`system_server`、`/system/framework` 或任何 APK 运行时。
- 实际运行的是 Sony 自有守护进程集合（`hagodaemon`、`SoundServiceFw`、`MediaStoreService` 等），仅复用了少量 Android 用户态组件（`init` 属性系统、toolbox、`adbd`）。
- 设备**没有 fastboot、没有 Android Recovery、也没有 `adb sideload`**。所有底层读写要么在系统内走块设备，要么走 MediaTek Preloader / BROM 协议。

## musicOS 的定位

musicOS 是为 MT8590 系列 Walkman 打造的独立开源用户态系统，不是原厂 UI 换皮：

- **复用原厂内核与闭源底材**：保留 Sony 3.10.26 GPL 内核、原厂分区表以及运行时从只读 `/system` 加载的驱动与 Mali EGL 库，不重写裸机 BSP。
- **完全替换用户态**：用精简的 Buildroot + glibc Linux 替代 `hagodaemon` 与 `SoundServiceFw`，运行原生 C 音频守护进程（`musicosd`）与可热切换前端。
- **零侵入式双启动**：只修改 `p8`（`bootimg`）并把系统镜像放在 `p27`，不碰 `boot0`（Preloader）、`p7`（LK）、`p19`（原厂 `/system`）与 `p28`（原厂 `/data`）。

## 四层结构

```mermaid
flowchart TD
    B0["boot0 (Preloader) → p7 (LK) · 闭源，原封保留"]
    P8["p8: Sony 3.10.26 内核 + musicOS initramfs（bootui / WDT 救援 / 独立 UMS）"]
    SONY["原厂 Sony 系统（直接 exec /init.real）"]

    subgraph P27 ["p27 只读 A/B Rootfs"]
        INIT["系统服务层（S00..S96：NVP · DAC · CONSYS BT/Wi-Fi · EQ · battd · Avahi）"]
        DAEMON["守护层：musicosd · musicos-airplayd · musicos-webd"]
        UI["前端层：musicos-shell (LVGL) · musicos-ui-classic（热切换不断音）"]
        INIT --> DAEMON --> UI
    end

    B0 --> P8
    P8 -->|"选 Sony"| SONY
    P8 -->|"switch_root"| P27
```

各层解耦：只换用户态只需更新 `p27` 下的单个 `.ext4` 槽位镜像，不必动 `p8`；修改内核扩展通过独立的树外 `.ko` 模块加载，不必重编主内核。

## 非目标

- **不复刻 Sony 专有音效（DSEE HX / AI、Clear Phase、Vinylizer）**：这些均为绑定原厂框架的闭源 CPU 软件 DSP（实证见[硬件子系统](../hardware/subsystems.md#dsee-与原厂音效的真实实现)）。musicOS 只做自有开源音频链与 CXD3778GF 硬件 5 段 EQ。
- **不追求零闭源固件**：Preloader/LK、Mali 用户态及芯片射频/音频固件直接从设备原厂分区按需读取，不打包进开源仓库。
- **不提供官方一键刷机包或带专有资产的成品镜像**：所有组件均可从源码复现，原厂依赖由用户从自有设备提取。
