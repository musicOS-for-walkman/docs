# 变砖分级与恢复

Walkman 的恢复能力取决于启动链损坏到哪一层：只要 `boot0`（Preloader）完好，系统、内核、甚至分区表损坏都可以靠 USB 救活。

## 四级恢复通道总览

| 等级 | 设备现象 | 恢复通道 | 工具 | 验证状态 |
|---|---|---|---|---|
| **① 轻度异常** | 系统可启动，有 Root ADB | ADB 直接写回单分区 | `tools/recovery/restore.sh` | 已实测 |
| **② 启动失败（Preloader 完好）** | 无法开机，插线出现 `0e8d:2000` | **MTK Preloader + DA（主力）** | `flash_tool` / `mtkclient 1.63` | 读写均已实测 |
| **③ 硬件引导损坏** | `boot0` 坏掉，出现 `0e8d:0003` | 芯片内掩膜 **BROM** | `mtkclient`（含 `0x8590` payload） | 上游支持，未实测 |
| **④ 卡在更新界面** | 仅能进更新模式或大容量存储 | 官方 UPG + SCSI | StockRevert / Sony 更新器 / `scsitool` | 官方机制 |

---

## 1. 系统可启动：ADB 写回

使用代码仓内的统一入口 `musicOS/tools/recovery/restore.sh`。它在写入前会强制核对**机型、序列号、manifest 字节数与 MD5**，并检查 `/proc/mounts`，拒绝覆盖当前已挂载分区。

```bash
cd musicOS/tools/recovery

# 查看备份里包含的分区
./restore.sh <backup-dir> list

# 仅恢复引导分区（最常用）
./restore.sh <backup-dir> bootimg recovery

# 恢复除 android/contents/usrdata/cache/var/db 外的固件分区
NO_REBOOT=1 ./restore.sh <backup-dir> all
```

修复启动循环（如误写了 `misc`）：

```bash
MUSICOS_EXPECT_SERIAL=<YOUR_SERIAL> \
  ./fix-bootloop.sh misc <backup-dir>
```

> 切勿在系统运行时强制覆盖正在挂载的 `android`（`p19`）、`var`、`db`、`usrdata`（`p28`）；需要重写这些分区时请走下面的 Preloader 通道。

---

## 2. Preloader 模式（主力救砖通道）

不需要设备能开机，也不需要 ADB。

### 进入步骤（MT8590 实测）

1. 先在主机端**提前敲好并运行**刷机命令（Preloader 窗口仅约 **1 秒**，命令必须先进入等待状态）。
2. 取出 microSD 卡，将 Walkman **彻底关机**（卡死时可长按电源键强制断电）。
3. **按住 `音量-` + `播放/暂停` 不放**。
4. 插入已连好电脑的 USB 线，工具捕获握手后即可松手。

主机内核日志（`dmesg -w`）应出现：

```text
idVendor=0e8d, idProduct=2000
Product: MT65xx Preloader
```

### 使用 `flash_tool` 写回（推荐）

单分区写回（例如还原 `p8 bootimg`，耗时仅数秒）：

```bash
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R -F <backup-dir>/parts/bootimg.img
```

整段写回 `firmware_area.img`（`0x0 .. p29` 起点，约 2.3 GiB，速率约 1.7 MB/s，耗时 20–25 分钟，**不动音乐分区**）：

```bash
flash_tool -n -d DA.bin -a 0 -l 0x92f80000 -R -F <backup-dir>/firmware_area.img
```

> 可用下面一行脚本直接从 `manifest.json` 导出任意分区的 `-a`（偏移）与 `-l`（长度）参数：
> ```bash
> python3 -c "import json; m=json.load(open('<backup-dir>/manifest.json')); \
>   print('\n'.join(f\"{p['name']:<10} -a 0x{p['start_sector']*512:x} -l 0x{p['bytes']:x}\" for p in m['partitions']))"
> ```

### 使用 `mtkclient`（备选，限 1.63 版本）

```bash
# 单分区写回
mtk w <backup-dir>/parts/bootimg.img bootimg

# 整段写回
mtk wf <backup-dir>/firmware_area.img
```

---

## 3. BROM 模式（最后手段）

当 `boot0` 被写坏导致无法进入 Preloader 时，芯片会自动回落到不可擦除的掩膜 BROM（USB ID `0e8d:0003`）。`mtkclient` 包含 MT8590（`0x8590`）payload，理论上可重新烧写 `boot0` 及整片 eMMC。

> **日常防呆原则**：musicOS 与 `bootui` 全程不触碰 `boot0`；除非明确知道后果，否则不要手动解除 `/sys/block/mmcblk0boot0/force_ro` 并改写 `boot0`。

---

## 4. 官方更新模式兜底

如果 Preloader 工具不便使用，且设备仍能进入官方更新流程，可按[原厂固件与 UPG 通道](../modding/stock-firmware.md)刷回原厂系统（若曾安装第三方 CFW，务必先跑 StockRevert）。

---

## 强烈建议：动手前做一次 5 分钟恢复演练

不要等到真的变砖才第一次测 Preloader 通道。在机器健康时做一次低风险演练：

1. 跑通主机 udev 规则（见[主机环境与工具](../modding/host-setup.md)）。
2. 用 `flash_tool -d DA.bin -a 0x0 -l 0x400000 -D test_head.bin` 尝试在 Preloader 模式下回读前 4 MiB，并与备份中的 `disk_head.img` 核对 MD5。
3. （可选）用 `flash_tool` 把备份里的 `parts/logo.img` 原样写回 `p12`（`-a 0x4800000 -l 0x300000`）再读回比对。`logo` 分区不影响启动，是风险最低的写入测试靶点。

这三步跑通后，整条救砖链路才算真正落袋。
