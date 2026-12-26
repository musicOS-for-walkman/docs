# p8 initramfs 引导层

musicOS 通过替换 `p8`（`bootimg`，16 MiB）里的 ramdisk 实现双系统引导与救援，**不替换原厂 Linux 3.10.26 内核，也不改写 `boot0`、`p7`、`p19` 或 `p28`**。

## 工作原理与安全设计

1. **最小 PID 1 选择器**：原厂 `/init` 被重命名为 `/init.real`（`/sbin/ueventd` 保持指向 `/init.real`），由轻量 shell `/init` 与 `/boot.sh` 接管早期启动。
2. **运行时按需加载原厂图形/按键组件**：`initramfs` 镜像本身**不包含**任何闭源二进制。启动时只读挂载 `p19`（`/system`），按需加载：
   - `/system/lib/modules/lcd.ko`
   - `/system/lib/modules/wm_key.ko eint_num_key_wake=6`
   - `/system/lib/libEGL.so` / `libGLESv2.so` → `libMali_linux.so`
3. **无死循环 WDT 保护**：在 `switch_root` 进入 musicOS 前，引导层会先写入一次性标记 `/contents/musicOS/boot.once=sony`。若 rootfs 早期挂死触发硬件看门狗复位，下次开机会直接把控制权交给原厂系统；只有当 musicOS 的 `S00musicos` 成功通过 `/proc/wdk` 禁用 WDT 后，才会清除该标记。
4. **失败自动回退**：槽位镜像缺失、挂载失败或 `/sbin/init` 校验不通过时，清理挂载点并直接 `exec /init.real`，不会卡死在反复重启里。

## 启动目标查找顺序

选定 musicOS 时，引导层读取 `/contents/musicOS/boot.default`（`a` / `b` / `sony`）：

1. 优先尝试默认槽位镜像，不可用则自动尝试另一槽位（`rootfs-a.ext4` / `rootfs-b.ext4`），最后回退 `rootfs.ext4`。
2. 每个槽位优先从 **`p27`（`/opt3/musicOS/`）** 查找，找不到时才回退迁移期旧路径 `/contents/musicOS/`。
3. 选定后以只读 loop 挂载 rootfs、将 `p27` 以 `rw` bind 进新 root 的 `/opt3`，最后 `switch_root /newroot /sbin/init`。

::: warning 已知原厂回退排查项
在纯净 Sony 2.02 基座上，通过 `boot.once=sony` 链式回退 `/init.real` 时，原厂 `appmgrservice` 存在约 16 秒后触发重启的排查项（详见代码仓 `docs/sony-selector.md`）。如需切回纯净原厂长期使用，直接刷回备份的 `parts/bootimg.img` 即可恢复。
:::

## 构建 `p8` 引导镜像

构建依赖：`cpio`、`gzip`、`python3`、`make`、`zig`。编译期使用 `scripts/gen-egl-stub.sh` 生成空 EGL/GLES 链接桩。

### NW-ZX300A（480×800）

```bash
cd musicOS

# 从在线设备或本地备份提取原厂 p8 内核与基础 ramdisk
./scripts/fetch-device-assets.sh --p8 /path/to/backup/parts/bootimg.img
. .tmp/device-assets/env.sh

# 打包 p8 镜像
./initramfs/build.sh
```

产物位于 `initramfs/out/boot-initramfs-16m.img`。

### NW-WM1A（480×854）

WM1A 的分区偏移与 ZX300A 完全一致，但需使用 WM1A 自己的原厂 `p8` 与 `PANEL_H=854` 配置：

```bash
cd musicOS
STOCK_BOOT=/path/to/wm1a-p8-stock.img BASE_ROOT=/path/to/wm1a-rd-stock \
  ./scripts/build-initramfs-wm1a.sh
```

产物位于 `initramfs/out/wm1a/boot-initramfs-wm1a-16m.img`。

## 刷入与回滚

仅覆盖 `p8`（偏移 `0x2180000`，长度 `0x1000000`），通过 [Preloader 模式](../backup-recovery/recovery.md#2-preloader-模式主力救砖通道)刷写：

```bash
# 刷入新引导（WM1A 替换为对应的 wm1a 镜像路径）
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R \
  -F musicOS/initramfs/out/boot-initramfs-16m.img

# 随时还原原厂引导
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R \
  -F <backup-dir>/parts/bootimg.img
```

> 仅更新 `musicOS` 系统时**不需要**重新刷写 `p8`；只有修改了 `initramfs` 脚本或 `bootui` 本体才需重刷。
