#!/usr/bin/env bash
# Installazione leggera di Lumina su Raspberry Pi (64 bit, Debian/Raspberry Pi OS), senza Docker.
# Uso, dalla cartella del progetto copiata sul Raspberry:   bash deploy/raspberry-native/install.sh
# Variabili opzionali:  DATA_DIR=/mnt/ssd/lumina  (cartella dati, meglio un SSD)   NODE_MAJOR=22
set -euo pipefail
cd "$(dirname "$0")/../.."
DATA_DIR="${DATA_DIR:-/var/lib/lumina}"
NODE_MAJOR="${NODE_MAJOR:-22}"
[ "$(uname -m)" = "aarch64" ] || { echo "Serve un sistema a 64 bit (aarch64)."; exit 1; }

if [ ! -x /opt/node/bin/node ]; then
  echo "==> Installazione di Node.js ${NODE_MAJOR} in /opt/node"
  BASE="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  LINE="$(curl -fsSL "$BASE/SHASUMS256.txt" | grep 'linux-arm64.tar.xz')"
  FILE="$(echo "$LINE" | awk '{print $2}')"
  curl -fsSL -o "/tmp/$FILE" "$BASE/$FILE"
  (cd /tmp && echo "$LINE" | sha256sum -c -)
  sudo mkdir -p /opt/node && sudo tar -xJf "/tmp/$FILE" -C /opt/node --strip-components=1 && rm -f "/tmp/$FILE"
fi

id lumina >/dev/null 2>&1 || sudo useradd --system --home-dir /opt/lumina --shell /usr/sbin/nologin lumina
sudo mkdir -p /opt/lumina "$DATA_DIR"
sudo chown lumina:lumina /opt/lumina "$DATA_DIR"; sudo chmod 750 "$DATA_DIR"

echo "==> Copia dell'applicazione"
tar --exclude=node_modules --exclude=data --exclude=.env --exclude=deploy -cf - . | sudo -u lumina tar -xf - -C /opt/lumina
(cd /opt/lumina && sudo -u lumina env PATH=/opt/node/bin:$PATH nice -n 15 npm ci --omit=dev --no-audit --no-fund --cache /tmp/npm-lumina; sudo rm -rf /tmp/npm-lumina)

if [ ! -f /opt/lumina/.env ]; then
  sed "s#^DATA_DIR=.*#DATA_DIR=${DATA_DIR}#" deploy/raspberry-native/lumina.env.example | sudo -u lumina tee /opt/lumina/.env >/dev/null
  sudo chmod 600 /opt/lumina/.env
fi
sed "s#/mnt/gpsdata/lumina#${DATA_DIR}#g; /mnt-gpsdata.mount/d; s#^RequiresMountsFor=.*#RequiresMountsFor=${DATA_DIR}#" deploy/raspberry-native/lumina.service | sudo tee /etc/systemd/system/lumina.service >/dev/null
sudo systemctl daemon-reload && sudo systemctl enable --now lumina
sleep 4; curl -fsS http://127.0.0.1:3000/healthz && echo
cat <<MSG

Fatto. Prossimi passi:
  1) Crea l'account del fotografo:
     sudo -u lumina env \$(grep -v '^#' /opt/lumina/.env | xargs) /opt/node/bin/node /opt/lumina/scripts/create-user.js EMAIL PASSWORD "Nome"
  2) Pubblica con Tailscale Funnel (porta libera: 443, 8443 oppure 10000):
     sudo tailscale funnel --bg --https=8443 http://127.0.0.1:3000
MSG
