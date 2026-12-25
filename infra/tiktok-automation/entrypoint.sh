#!/bin/sh
# Xvfb (дисплей) → fluxbox (окна) → x11vnc → noVNC → FastAPI.
set -eu
: "${TIKTOK_AUTOMATION_TOKEN:?Задайте TIKTOK_AUTOMATION_TOKEN в .env}"
: "${TIKTOK_VNC_PASSWORD:?Задайте TIKTOK_VNC_PASSWORD в .env}"

umask 077
rm -f /tmp/.X99-lock
Xvfb "$DISPLAY" -screen 0 1920x1080x24 -nolisten tcp &
i=0
while [ ! -S /tmp/.X11-unix/X99 ]; do
  i=$((i + 1)); [ "$i" -lt 50 ] || { echo "Xvfb не запустился" >&2; exit 1; }
  sleep 0.2
done
fluxbox >/dev/null 2>&1 &

x11vnc -storepasswd "$TIKTOK_VNC_PASSWORD" "$HOME/.vncpass" >/dev/null 2>&1
unset TIKTOK_VNC_PASSWORD
x11vnc -display "$DISPLAY" -rfbauth "$HOME/.vncpass" -localhost -rfbport 5900 -forever -shared -quiet >/dev/null 2>&1 &
websockify --web=/usr/share/novnc 7900 localhost:5900 >/dev/null 2>&1 &

exec uvicorn main:create_app --factory --host 0.0.0.0 --port 8000 --no-access-log
