# 构建、刷槽与回滚

musicOS 的系统主体是一份 **128 MiB 只读 ext4** 镜像，基于固定的 **Buildroot 2026.02.3 LTS + glibc** 构建，支持 **A/B 双槽独立更新与秒级回滚**。

## 1. 获取或构建系统镜像

::: tip 可直接下载 CI 预构建 Rootfs（`initrd` 仍需本地处理）
无需在本地完整编译 Buildroot，可直接从 [GitHub Releases](https://github.com/musicOS-for-walkman/musicOS/releases) 或 [GitHub Actions（`rootfs.yml`）](https://github.com/musicOS-for-walkman/musicOS/actions/workflows/rootfs.yml) 下载 CI 构建好的对应机型（`zx300a` / `wm1a`）rootfs 镜像（`rootfs-a/b.ext4.gz` 与 `.sha256`）。

不过，绑定原厂引导资产的 **`initrd`（`p8` 引导镜像）**（以及可选蓝牙 codec 插件）目前仍需在本地基于自己的原厂备份处理：你可以直接使用 **[在线 `initrd` 补丁工具](../tools/p8-patcher.md)**（仅在浏览器本地处理，绝不上传镜像到任何服务器），或交给 **coding agent** 按仓库脚本跟进构建和刷写。
:::

若选择本地从源码构建，首次构建会自动下载 Buildroot 源码与依赖（校验 SHA-256，磁盘占用约 5–8 GB）并拉取 LVGL 9.6。

### 构建完整 A/B Rootfs

```bash
cd musicOS

# NW-ZX300A（480×800，输出树 out/musicos/）
make -C tools/eq
./scripts/buildroot.sh

# NW-WM1A（480×854，输出树 out/musicos-wm1a/，与 ZX300A 互不覆盖）
make -C tools/eq
./scripts/buildroot.sh wm1a
```

`buildroot.sh` 会自动编译并校验完整的 split 五件套（`musicosd`、`musicos-airplayd`、`musicos-launcher`、`musicos-shell`、`musicos-ctl`）、`musicos-ui-classic` 与 Rust `musicos-webd`；若任一关键产物缺失，`post-build.sh` 会直接报错退出（fail-closed）。

### 校验产物

```bash
# 以 ZX300A 为例（WM1A 路径为 out/musicos-wm1a/images）
(cd out/musicos/images && sha256sum -c rootfs-a.ext4.sha256 rootfs-b.ext4.sha256)

# 确认 ext4 未启用 3.10 不支持的特性（不应出现 64bit / metadata_csum / orphan_file）
dumpe2fs -h out/musicos/images/rootfs.ext2 2>/dev/null | grep 'Filesystem features'
```

### 日常开发增量构建

```bash
# 仅在主机上编译调试版（桌面 SDL3 窗口）
make -C player host

# 在已有 Buildroot 输出树中秒级重编 player 包并重新打包
make -C out/musicos musicos-player-rebuild MUSICOS_DEVICE=zx300a
```

> 修改 `br2-external/configs/musicos_defconfig` 后，需执行一次 `./scripts/buildroot.sh reconfigure` 让新配置生效。

---

## 2. 刷入 A/B 槽位

槽位镜像存放在 **`p27`（`/opt3/musicOS/rootfs-{a,b}.ext4`）**，默认启动槽记录在 `/contents/musicOS/boot.default`。

推荐始终往**当前未运行的备用槽**写入新镜像（例如当前在 A 槽，就刷入 B 槽），确认正常后再切换默认槽：

```bash
# 示例：向 B 槽写入 WM1A 镜像并校验（ZX300A 将路径改为 out/musicos/images/）
adb push out/musicos-wm1a/images/rootfs-b.ext4.gz /contents/musicOS/

adb shell '
  gunzip -c /contents/musicOS/rootfs-b.ext4.gz > /opt3/musicOS/rootfs-b.ext4.new &&
  sha256sum /opt3/musicOS/rootfs-b.ext4.new &&
  mv -f /opt3/musicOS/rootfs-b.ext4 /opt3/musicOS/rootfs-b.ext4.prev 2>/dev/null || true
  mv /opt3/musicOS/rootfs-b.ext4.new /opt3/musicOS/rootfs-b.ext4 &&
  rm -f /contents/musicOS/rootfs-b.ext4.gz &&
  sync
'

# 核对输出的 sha256 与本机 rootfs-b.ext4.sha256 一致后，切换默认槽并重启
adb shell 'echo b > /contents/musicOS/boot.default && sync && musicos-shutdown reboot'
```

> 若设备当前运行在 **Sony 原厂系统** 下，原厂缺少 `sha256sum` 且 `rm` 不支持 `-f`，可先进入 `bootui` 或已有 musicOS 槽再刷，或在主机端解压后用 `md5sum` 核对。

---

## 3. 回滚与日志采集

### 快速回滚
- **开机直接切槽**：在 `bootui` 菜单手动选另一槽位启动。
- **命令行恢复上一版镜像**：
  ```bash
  adb shell 'mv /opt3/musicOS/rootfs-b.ext4.prev /opt3/musicOS/rootfs-b.ext4 && echo a > /contents/musicOS/boot.default && sync'
  ```

### 一键收集排障日志

```bash
./scripts/collect-debug-log.sh --tag <issue-name>
```

自动拉取 `player.log`、`power.log`、`usb.log`、`rootfs.log`、`hang-*.log`、`dmesg`、`last_kmsg`、`wakeup_sources` 及蓝牙/USB 状态并打包。
