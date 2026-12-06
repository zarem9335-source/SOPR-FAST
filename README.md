# SOPR FAST — Gaming Network Booster & Low-Latency WireGuard Tunneling System

**SOPR FAST** is a production-ready, commercial-grade gaming network booster (similar to GearUP Booster / ExitLag) designed for Windows gamers, complete with an Admin Web Panel, FastAPI licensing & WireGuard node management backend, a privileged Go (`wireguard-go` + `WinTUN`) tunneling core engine, and an Electron + React + TailwindCSS desktop client.

---

## Architecture Overview

```
SOPR-FAST/
├── backend/                        # FastAPI Backend + Dark Admin Web Dashboard
│   ├── app/
│   │   ├── main.py                 # FastAPI entrypoint, background subscription sync scheduler
│   │   ├── config.py               # Environment & cryptographic secrets configuration
│   │   ├── database.py             # SQLAlchemy async/sync DB setup (SQLite / PostgreSQL)
│   │   ├── models.py               # SQLAlchemy ORM models (Admin, ServerNode, Subscription, License, Game, AuditLog)
│   │   ├── schemas.py              # Pydantic v2 validation & response schemas
│   │   ├── security.py             # JWT auth, bcrypt hashing, AES-256-GCM ephemeral config encryption
│   │   ├── subscription_parser.py  # Multi-format WireGuard subscription fetcher & parser (JSON, Base64, INI)
│   │   └── routers/
│   │       ├── admin.py            # Admin login, servers, subscriptions, licenses, HWID reset, games, stats
│   │       └── client.py           # Client license activation, 15m heartbeat, ephemeral encrypted tunnel config, update manifest
│   ├── static/
│   │   └── index.html              # Single-file SPA Admin Dashboard (Tailwind + Alpine.js/Vanilla JS)
│   ├── requirements.txt
│   └── .env.example
├── deploy/
│   └── install.sh                  # One-line Ubuntu 22.04/24.04 VPS installer (Systemd + Nginx + SSL ready)
├── client-core/                    # Privileged Go Windows Service & WinTUN WireGuard Engine
│   ├── go.mod
│   ├── main.go                     # Named Pipe IPC server (`\\.\pipe\SoprFastCore`), admin elevation check
│   ├── hwid.go                     # SHA-256 Hardware ID (Motherboard UUID + CPU ID + Disk Serial via WMI/PowerShell)
│   ├── tunnel_windows.go           # In-memory `wireguard-go` + `WinTUN` adapter lifecycle & UAPI IPC configuration (Zero disk writes)
│   ├── split_tunnel_windows.go     # Process-based split tunneling & Windows Filtering Platform (WFP) / WinDivert / Route manager
│   └── telemetry.go                # Real-time UDP/ICMP ping, jitter, packet loss probe & network reset (DNS/Winsock flush)
├── client-ui/                      # Electron + React + TypeScript + TailwindCSS Desktop App
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── index.html
│   ├── electron/
│   │   ├── main.ts                 # Electron main process, System Tray, Auto-Updater, IPC bridge to Go Named Pipe
│   │   └── preload.ts              # ContextBridge secure API exposure
│   └── src/
│       ├── main.tsx
│       ├── App.tsx                 # State machine: License Gate -> Games Dashboard -> Boost Telemetry View + Settings Modal
│       ├── index.css               # Custom dark glassmorphism & gaming neon styling
│       ├── types.ts                # TypeScript interfaces
│       └── components/
│           ├── LicenseGate.tsx     # Screen 1: License Key activation gate with HWID binding
│           ├── GamesDashboard.tsx  # Screen 2: Game grid, auto-scanner, custom .exe picker, license countdown
│           ├── BoostView.tsx       # Screen 3: Animated BOOST button, server selector + live ping, SVG real-time ping graph
│           └── SettingsModal.tsx   # System Tray, Auto-Start, Full-Tunnel toggle, Network Reset, Auto-Updater
└── .github/
    └── workflows/
        └── build-windows.yml       # Automated CI/CD pipeline building Go binary + WinTUN + Electron NSIS `.exe`
```

---

## Security & Zero-Leak Design

1. **Strict License Gate**: Users cannot view server locations, game lists, or initiate tunnels without an active license key (`SOPR-XXXX-XXXX-XXXX`).
2. **Hardware Binding (HWID)**: Computes a deterministic SHA-256 fingerprint combining Windows Motherboard SMBIOS UUID, CPU ProcessorId, and System Drive Serial Number.
3. **Ephemeral In-Memory WireGuard Configs**:
   - When clicking **BOOST**, the desktop client sends an authenticated request (`license_key`, `hwid`, `node_id`, `ephemeral_session_key`).
   - The backend derives a per-request **AES-256-GCM** encryption key (`HKDF-SHA256(MASTER_KEY, license_key + hwid + nonce)`) and encrypts the WireGuard peer parameters with a 60-second TTL signature.
   - The Electron main process passes the encrypted blob directly over a local Windows Named Pipe (`\\.\pipe\SoprFastCore`) to the privileged Go service, which decrypts it **strictly in RAM**, configures `wireguard-go` via its in-memory UAPI socket, and immediately zeroes out the memory buffer (`memzero`). **No `.conf` file ever touches the filesystem.**
4. **15-Minute Heartbeat Enforcement**: If a license expires or is revoked by an admin, the next heartbeat (or immediate push check) drops the WinTUN interface, restores default routes, and locks the UI back to the License Gate.

---

## Quick Start

### 1. Deploy Backend & Admin Panel (Ubuntu VPS)
```bash
sudo bash deploy/install.sh
```
Access the Admin Panel at `http://<YOUR_SERVER_IP>:8000/admin` (or configure Nginx with your domain).

### 2. Build Windows Client Locally
Requirements: Go 1.22+, Node.js 20+, Windows 10/11 x64.
```bash
# 1. Build Go Core Engine
cd client-core
go build -ldflags="-s -w" -o ../client-ui/resources/sopr-core.exe .

# 2. Download official WinTUN x64 binary (`wintun.dll`) into `client-ui/resources/wintun.dll`

# 3. Build Electron + React NSIS Installer
cd ../client-ui
npm install
npm run dist:win
```
The compiled installer will be output to `client-ui/release/SOPR-FAST-Setup-1.0.0.exe`.
