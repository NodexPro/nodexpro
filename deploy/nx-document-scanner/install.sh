#!/usr/bin/env bash
# NodexPro nx_document_scanner — Ubuntu 24.04 LTS x86_64
# Run as root on a new OVH VPS-2. Does not purchase anything. Does not start until env is filled.
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run as root" >&2
  exit 1
fi
if [[ "$(uname -m)" != "x86_64" ]]; then
  echo "x86_64 required" >&2
  exit 1
fi

PKG_DIR="$(cd "$(dirname "$0")" && pwd)"
install -d -m 0755 /opt/nx-document-scanner /etc/nx-document-scanner /run/nx-document-scanner/clamav-tmp
id -u nxadmin >/dev/null 2>&1 || adduser --disabled-password --gecos "NodexPro admin" nxadmin
id -u nxscanner >/dev/null 2>&1 || adduser --system --group --home /opt/nx-document-scanner --shell /usr/sbin/nologin nxscanner

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  clamav clamav-daemon clamav-freshclam \
  ufw fail2ban unattended-upgrades apt-listchanges \
  ca-certificates curl gnupg

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

install -m 0644 "$PKG_DIR/sysctl-scanner.conf" /etc/sysctl.d/99-nx-document-scanner.conf
sysctl --system >/dev/null
install -m 0644 "$PKG_DIR/clamd.conf" /etc/clamav/clamd.conf
install -m 0644 "$PKG_DIR/freshclam.conf" /etc/clamav/freshclam.conf
install -d -m 0755 /etc/systemd/system/clamav-daemon.service.d
install -m 0644 "$PKG_DIR/clamav-daemon.service.d-override.conf" /etc/systemd/system/clamav-daemon.service.d/override.conf
install -m 0644 "$PKG_DIR/nx-document-scanner.service" /etc/systemd/system/nx-document-scanner.service
if [[ ! -f /etc/nx-document-scanner.env ]]; then
  install -m 0600 "$PKG_DIR/nx-document-scanner.env.example" /etc/nx-document-scanner.env
fi
chown nxscanner:nxscanner /etc/nx-document-scanner.env
chmod 600 /etc/nx-document-scanner.env

install -d -m 0750 /run/nx-document-scanner /run/nx-document-scanner/clamav-tmp
chown nxscanner:clamav /run/nx-document-scanner
chown clamav:clamav /run/nx-document-scanner/clamav-tmp
usermod -aG clamav nxscanner || true

cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF

ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw --force enable

install -m 0644 "$PKG_DIR/sshd-scanner.conf" /etc/ssh/sshd_config.d/99-nx-document-scanner.conf.example
echo "SSH hardening example copied. Enable only after nxadmin has your public key."

systemctl daemon-reload
systemctl enable --now clamav-freshclam
systemctl enable clamav-daemon
systemctl restart clamav-daemon || true
systemctl enable nx-document-scanner
# Do not start the worker until /etc/nx-document-scanner.env has a real token and API URL.

echo "Installed. Fill /etc/nx-document-scanner.env, copy worker dist to /opt/nx-document-scanner, then: systemctl start nx-document-scanner"
echo "Do not place SUPABASE_SERVICE_ROLE_KEY, JWT secret, or postgres passwords on this host."
