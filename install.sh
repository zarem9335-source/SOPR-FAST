#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo "  SOPR FAST — Ubuntu VPS Production Installer"
echo "============================================================"

if [[ $EUID -ne 0 ]]; then
   echo "Please run as root: sudo bash install.sh"
   exit 1
fi

INSTALL_DIR="/opt/sopr-fast"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

apt-get update -y
apt-get install -y python3 python3-venv python3-pip nginx openssl curl

mkdir -p "$INSTALL_DIR"
cp -r "$PROJECT_ROOT/backend/"* "$INSTALL_DIR/"

python3 -m venv "$INSTALL_DIR/venv"
"$INSTALL_DIR/venv/bin/pip" install --upgrade pip
"$INSTALL_DIR/venv/bin/pip" install -r "$INSTALL_DIR/requirements.txt"

if [[ ! -f "$INSTALL_DIR/.env" ]]; then
  JWT_SECRET=$(openssl rand -hex 32)
  ENC_SECRET=$(openssl rand -hex 32)
  ADMIN_PASS=$(openssl rand -base64 14)

  cat > "$INSTALL_DIR/.env" <<EOF
APP_NAME="SOPR FAST Control Plane"
DATABASE_URL="sqlite+aiosqlite:///$INSTALL_DIR/sopr_fast.db"
JWT_SECRET_KEY="$JWT_SECRET"
CONFIG_ENCRYPTION_MASTER_KEY="$ENC_SECRET"
ADMIN_USERNAME="admin"
ADMIN_PASSWORD="$ADMIN_PASS"
CLIENT_LATEST_VERSION="1.0.0"
CLIENT_DOWNLOAD_URL="https://github.com/your-org/sopr-fast/releases/latest/download/SOPR-FAST-Setup-1.0.0.exe"
EOF

  echo ""
  echo ">>> GENERATED INITIAL ADMIN CREDENTIALS (SAVE THESE!):"
  echo "    Username: admin"
  echo "    Password: $ADMIN_PASS"
  echo ""
fi

cat > /etc/systemd/system/sopr-fast.service <<EOF
[Unit]
Description=SOPR FAST Gaming Booster API & Admin Control Plane
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=$INSTALL_DIR/.env
ExecStart=$INSTALL_DIR/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 2
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/nginx/sites-available/sopr-fast <<EOF
server {
    listen 80;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

ln -sf /etc/nginx/sites-available/sopr-fast /etc/nginx/sites-enabled/sopr-fast
rm -f /etc/nginx/sites-enabled/default

systemctl daemon-reload
systemctl enable sopr-fast
systemctl restart sopr-fast
systemctl restart nginx

SERVER_IP=$(curl -s ifconfig.me || hostname -I | awk '{print $1}')
echo "============================================================"
echo "  SOPR FAST deployed successfully!"
echo "  Admin Panel URL : http://$SERVER_IP/admin"
echo "  API Endpoint    : http://$SERVER_IP/api/client"
echo "============================================================"
