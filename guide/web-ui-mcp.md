# Web UI & MCP

`musicos-webd` provides a browser-based management console (library browsing, uploads, hardware PEQ editing, device settings) and a stateless **`/mcp`** endpoint for AI agents and sync scripts.

## Starting the Service

1. Connect to Wi-Fi ([Wi-Fi & SSH](wifi-ssh.md)), or toggle **Wi-Fi** directly at the top of the `API & MCP` page.
2. Open **`Settings → API & MCP`** (or the `API & MCP` tile) and pick a service mode:
   - **`Off`** *(default)*: service stopped.
   - **`LAN (Plain HTTP)`**: listens on `wlan0:8080` and broadcasts `_walkman._tcp` via Avahi. Use **only on trusted home/private networks**.
   - **`SSH Tunnel Only`**: binds `127.0.0.1:8080` only. On untrusted Wi-Fi, access it encrypted via:
     ```bash
     ssh -L 8080:127.0.0.1:8080 root@<walkman-ip>
     ```
     then open `http://127.0.0.1:8080` locally.

<div class="shot-row">
  <figure>
    <img src="/images/settings-web.png" alt="API and MCP settings page" />
    <figcaption><code>Settings → API &amp; MCP</code> showing the Wi-Fi switch, service modes, High Security toggle, and global revocation.</figcaption>
  </figure>
</div>

## Pairing a Browser

Every API and `/mcp` call requires authentication.

1. In `Settings → API & MCP`, start **Browser Pairing** to display an **8-digit one-time code** (valid for 5 minutes), the access URL (`http://<ip>:8080` or `walkman-<id>.local`), and a QR code.
2. Open the URL in your desktop or phone browser and submit the code to establish an authenticated session (`HttpOnly` + `SameSite=Strict` cookie).

## Creating Tokens for Scripts & MCP Clients

1. From your paired browser, open the token management page to create a scoped Bearer token (`wmk_...`) with only the permissions you need (`read`, `control`, `write`, `delete` — agents can never hold `manage`).
2. With **High Security Mode** enabled *(default)*, a confirmation dialog pops up on the Walkman screen; tap **Approve** within 60 seconds to issue the token.
3. Configure your MCP client or CLI script with:
   - Endpoint: `http://<walkman-ip>:8080/mcp` (or `http://127.0.0.1:8080/mcp` over SSH tunnel)
   - Header: `Authorization: Bearer wmk_...`

To invalidate all browser sessions and tokens immediately, tap **Revoke all sessions & tokens** on the Walkman.
