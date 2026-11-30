#!/usr/bin/env bash
# Mostra l'indirizzo pubblico attuale del tunnel di prova (*.trycloudflare.com).
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"
URL="$($SUDO docker logs lumina-tunnel 2>&1 | grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1)"
if [ -n "$URL" ]; then
  echo "Pannello:  $URL/dashboard"
  echo "Gallerie:  $URL/g/<indirizzo-galleria>"
else
  echo "Nessun indirizzo trovato. Il tunnel è attivo? Controllare con: $SUDO docker ps"
fi
