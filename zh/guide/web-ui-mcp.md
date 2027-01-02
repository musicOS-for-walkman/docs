# Web 管理台与 MCP

`musicos-webd` 提供浏览器管理台（曲库浏览、上传同步、硬件 PEQ 编辑与设备设置）以及无状态 **`/mcp`** 端点，供 AI Agent 或同步脚本调用。

## 启动服务

1. 先连接 Wi-Fi（见[Wi-Fi 与无线 SSH](wifi-ssh.md)），也可直接在 `API & MCP` 页面顶部打开 **Wi-Fi** 开关。
2. 进入 **`设置 → API & MCP`**（或从主页 `API & MCP` 入口打开），选择运行模式：
   - **`关闭`**（默认）：不启动服务，不监听任何端口。
   - **`局域网（纯 HTTP）`**：监听 `wlan0:8080` 并经 Avahi 广播 `_walkman._tcp`，**仅限可信家庭/私人局域网使用**。
   - **`仅 SSH 隧道`**：只监听 `127.0.0.1:8080`。在不可信 Wi-Fi 下配合 SSH 端口转发加密访问：
     ```bash
     ssh -L 8080:127.0.0.1:8080 root@<walkman-ip>
     ```
     随后在电脑浏览器打开 `http://127.0.0.1:8080`。

<div class="shot-row">
  <figure>
    <img src="/images/settings-web-zh.png" alt="API & MCP 设置页" />
    <figcaption><code>设置 → API &amp; MCP</code>：Wi-Fi 快捷开关、三档运行模式、高安全模式与一键吊销。</figcaption>
  </figure>
</div>

## 浏览器配对

全站读写 API 与 `/mcp` 均强制认证。

1. 在 `设置 → API & MCP` 开启 **浏览器配对**，屏幕会展示 **8 位一次性配对码**（5 分钟有效）、访问地址（`http://<ip>:8080` 或 `walkman-<id>.local`）及二维码。
2. 在电脑或手机浏览器打开该地址并提交配对码，即可获得已认证会话（`HttpOnly` + `SameSite=Strict` Cookie）。

## 为脚本与 MCP 客户端签发令牌

1. 在已配对的浏览器管理台中新建带作用域的 Bearer Token（`wmk_...`），按最小权限勾选 `read`、`control`、`write`、`delete`（Agent 令牌永不具备 `manage` 权限）。
2. 开启 **高安全模式**（默认开启）时，Walkman 屏幕会弹出二次确认窗，60 秒内点击 **允许** 才真正签发。
3. 在 MCP 客户端或脚本中配置：
   - Endpoint：`http://<walkman-ip>:8080/mcp`（SSH 隧道下为 `http://127.0.0.1:8080/mcp`）
   - 请求头：`Authorization: Bearer wmk_...`

需要立即作废所有设备访问权限时，点击页面底部的 **吊销全部会话与令牌** 即可。
