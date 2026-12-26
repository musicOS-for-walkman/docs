# 全机备份与校验

在刷写 `p8` 或修改任何分区之前，必须为**当前这台机器**留存一份通过校验的完整固件区备份，并另存副本到移动硬盘或 NAS。

::: danger 严禁跨机恢复
`pro_info`、`nvram`、`nvp`、`seccfg` 与 `boot0` 包含单机唯一的型号、序列号、射频/音频校准和锁定状态，切勿跨机写回。
:::

## 为什么不能只备份分区文件

eMMC 磁盘的分区表并不全部位于单个分区内：MBR 位于前 512 KiB，扩展逻辑分区表（**EBR 链**）散落在分区之间的未分配空隙中，磁盘末尾 1 MiB 还保留着一份 `PRELOADER` 头部备份（偏移明细见[分区表与 EBR 空隙](../hardware/partitions.md)）。

如果只逐个导出 `p1`–`p28` 而不保留头部与空隙，整段写回时内核将无法识别 `p26`–`p29`。因此完整备份必须包含：

- **`boot0.img` / `boot1.img`**：eMMC 硬件引导分区（`boot0` 即 MediaTek Preloader，4 MiB）
- **`disk_head.img` / `disk_tail.img`**：磁盘头部 MBR + 末尾 1 MiB 保留区
- **`parts/p1..p28`**：全部 28 个系统与固件分区（合计约 2.3 GiB，不含音乐分区 `p29`）
- **`firmware_area.img`**：覆盖 `0x0 .. 0x92F80000`（`0` 至 `p29` 起点）的可整段烧写镜像，供 Preloader 工具一次性救砖且不碰音乐区
- **`manifest.json`**：机型、序列号、各分区扇区偏移、长度与 MD5 清单

> `rpmb`（512 KiB）无法通过常规接口读写，正常刷机与恢复均不依赖它。

## 1. 在线抓取备份（需原厂 Root ADB）

`backup.sh` 位于代码仓 `tools/recovery/`，**必须在原厂 Sony 系统下运行**（依赖 `ro.model.number`、`ro.sony.version`、`ro.serialno` 属性，musicOS 的 `adbd` 不提供这些属性）。该脚本只读不写设备。

```bash
cd musicOS/tools/recovery

# 抓取固件区（p1..p28 + boot0/1 + 磁盘头尾 + 元数据）
OUT=/path/to/backup-dir ./backup.sh

# 如需一并拷贝 /contents 下的文件（耗时取决于媒体体积）
OUT=/path/to/backup-dir ./backup.sh --with-contents
```

> 切勿把备份目录提交进 Git 仓库。

## 2. 合成整段救砖镜像 `firmware_area.img`

Preloader 工具（`flash_tool` / `mtk wf`）整段恢复时需要从地址 `0x0` 连续写入一整块镜像：

```bash
python3 musicOS/tools/recovery/make-flashable.py <backup-dir> --skeleton <old-firmware_area.img>
```

脚本会生成 `firmware_area.img`、写入 `manifest.json` 的校验值，并在 `<backup-dir>/restore/` 下产出可直接执行的单分区与整段恢复脚本。

> **关于 `--skeleton`**：由于部分 EBR 扇区（`0x400000` / `0x480000`）位于分区镜像之间的空隙，单纯拼接 `parts/` 会把这些空隙填 0，导致内核丢失 `p26`–`p29`。首次制作时，请用 Preloader 模式直接读取设备前 5 MiB 以上头部（或读取整段 `0x0..0x92F80000`）作为基座，后续同机新备份可复用旧的 `firmware_area.img` 作为 `--skeleton`。

## 3. 离线校验（必做）

线缆松动可能导致静默截断。备份完成后务必在主机端跑一次校验（无需连接设备）：

```bash
./musicOS/tools/recovery/verify.sh <backup-dir>
```

确认输出全部为 `OK`、**0 problem(s)** 后，这份备份才可视为有效。

## 备份目录结构参考

```text
<backup-dir>/
├── firmware_area.img     # 2.3 GiB，0x0 ~ p29 起点，可直接整段烧写
├── parts/                # p1..p28 单分区镜像，便于只修个别分区
├── restore/              # 自动生成的 Preloader 恢复脚本
├── boot0.img             # eMMC boot0（MediaTek Preloader，4 MiB）
├── boot1.img             # eMMC boot1（4 MiB，通常全 0）
├── disk_head.img         # 磁盘头部 MBR/EBR
├── disk_tail.img         # 末尾 1 MiB 保留区
├── meta/                 # getprop、/proc/emmc、挂载表与抓取日志
└── manifest.json         # 机型、序列号、分区偏移、长度与 MD5
```
