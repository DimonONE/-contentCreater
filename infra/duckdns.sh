#!/bin/sh
# Раз в 5 минут сообщает DuckDNS текущий IP сервера. В лог — только смена ответа (OK / KO).
last=none
while true; do
  reply=$(wget -qO- -T 20 "https://www.duckdns.org/update?domains=${DUCKDNS_SUBDOMAIN}&token=${DUCKDNS_TOKEN}&ip=" 2>/dev/null)
  if [ "$reply" != "$last" ]; then
    echo "DuckDNS ${DUCKDNS_SUBDOMAIN}: ${reply:-no reply}"
    last="$reply"
  fi
  sleep 300
done
