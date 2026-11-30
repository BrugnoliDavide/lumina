#!/usr/bin/env bash
# Installazione di Lumina su Raspberry Pi (Raspberry Pi OS / Debian / Ubuntu a 64 bit), SENZA aprire porte sul router.
#
# Uso, dalla cartella del progetto copiata sul Raspberry:
#   bash deploy/raspberry/install.sh          # tunnel di prova (indirizzo casuale *.trycloudflare.com)
#   bash deploy/raspberry/install.sh named    # tunnel stabile sul proprio dominio (serve CLOUDFLARE_TUNNEL_TOKEN in .env)
#   bash deploy/raspberry/install.sh lan      # solo rete di casa, nessuna pubblicazione su Internet
set -euo pipefail

MODE="${1:-quick}"
case "$MODE" in quick|named|lan) ;; *) echo "Modalità non valida: $MODE (usare quick, named oppure lan)"; exit 1 ;; esac

cd "$(dirname "$0")/../.."
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

# 1. Architettura: le librerie native (sharp, better-sqlite3) sono precompilate per arm64.
ARCH="$(uname -m)"
if [ "$ARCH" != "aarch64" ] && [ "$ARCH" != "x86_64" ]; then
  echo "Sistema a $ARCH rilevato. Serve un sistema operativo a 64 bit (aarch64): reinstallare Raspberry Pi OS (64-bit)."
  exit 1
fi

# 2. Docker
if ! command -v docker >/dev/null 2>&1; then
  say "Installazione di Docker"
  curl -fsSL https://get.docker.com | $SUDO sh
fi
if ! $SUDO docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 non disponibile: installare il pacchetto docker-compose-plugin."
  exit 1
fi
DC() { $SUDO docker compose -f docker-compose.yml -f deploy/raspberry/compose.tunnel.yml "$@"; }

# 3. Configurazione
if [ ! -f .env ]; then
  say "Creazione del file .env"
  cp .env.example .env
fi
if [ "$MODE" = "named" ] && ! grep -Eq '^CLOUDFLARE_TUNNEL_TOKEN=.+' .env; then
  echo "Per la modalità 'named' aggiungere al file .env la riga CLOUDFLARE_TUNNEL_TOKEN=<token del tunnel Cloudflare>."
  exit 1
fi

# 4. Avvio dell'applicazione (prima del tunnel)
say "Costruzione e avvio di Lumina (la prima volta può richiedere alcuni minuti)"
DC up -d --build lumina
for i in $(seq 1 60); do
  if DC exec -T lumina node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" </dev/null 2>/dev/null; then break; fi
  sleep 2
  [ "$i" -eq 60 ] && { echo "Lumina non risponde. Log:"; DC logs --tail 50 lumina; exit 1; }
done

# 5. Account del fotografo, creato PRIMA di pubblicare il sito: nessun estraneo può registrarsi al suo posto.
USERS="$(DC exec -T lumina node -e "import('./src/db.js').then(m=>console.log(m.db.prepare('SELECT COUNT(*) AS n FROM users').get().n))" </dev/null)"
if [ "${USERS//[^0-9]/}" = "0" ]; then
  say "Creazione dell'account del fotografo"
  read -rp "Email: " EMAIL
  while true; do
    read -rsp "Password (min. 8 caratteri): " PW1; echo
    read -rsp "Ripeti la password: " PW2; echo
    [ "$PW1" = "$PW2" ] && [ "${#PW1}" -ge 8 ] && break
    echo "Le password non coincidono o sono troppo corte, riprovare."
  done
  read -rp "Nome o studio (facoltativo): " NAME
  DC exec -T lumina node scripts/create-user.js "$EMAIL" "$PW1" "$NAME" </dev/null
fi

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"

# 6. Pubblicazione tramite tunnel (nessuna porta aperta sul router)
if [ "$MODE" = "lan" ]; then
  $SUDO docker rm -f lumina-tunnel >/dev/null 2>&1 || true
  say "Fatto. Lumina è raggiungibile solo dalla rete di casa: http://${LAN_IP}:3000"
  exit 0
fi

say "Avvio del tunnel Cloudflare ($MODE)"
$SUDO docker rm -f lumina-tunnel >/dev/null 2>&1 || true
DC --profile "$MODE" up -d "tunnel-$MODE"

if [ "$MODE" = "quick" ]; then
  URL=""
  for _ in $(seq 1 45); do
    URL="$($SUDO docker logs lumina-tunnel 2>&1 | grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)"
    [ -n "$URL" ] && break
    sleep 2
  done
  if [ -z "$URL" ]; then
    echo "Indirizzo del tunnel non ancora disponibile. Verificare con: sudo docker logs lumina-tunnel"
    exit 1
  fi
  say "Fatto."
  echo "  Pannello del fotografo (da qualunque luogo): $URL/dashboard"
  echo "  Rete di casa:                               http://${LAN_IP}:3000"
  echo "  Attenzione: l'indirizzo *.trycloudflare.com cambia se il tunnel o il Raspberry si riavviano."
  echo "  Per rileggerlo: bash deploy/raspberry/tunnel-url.sh"
else
  say "Fatto. Lumina è pubblicata sull'indirizzo configurato nel tunnel Cloudflare."
  echo "  Rete di casa: http://${LAN_IP}:3000"
fi
