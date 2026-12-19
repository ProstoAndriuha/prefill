#!/bin/sh
# Run hourly as root. Show unresolved warnings at SSH login.
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
warnings=$(
  usage=$(df -P / | awk 'NR==2 {print int($5)}')
  if [ "$usage" -ge 75 ]; then echo "Root disk is $usage% full. Check docker system df."; fi
  if ! find /root/backups -name 'db-*.dump' -type f -size +0c -mmin -1560 -print -quit | grep -q .; then
    echo "No recent Prefill database dump found."
  fi
  if [ -e /run/reboot-required ]; then echo "Ubuntu requests a maintenance reboot."; fi
  if ! sshd -T | grep -qx 'passwordauthentication no'; then echo "Check SSH password authentication."; fi
)
if [ -n "$warnings" ]; then
  printf '%s\n' "$warnings" | logger -p daemon.warning -t prefill-watch
fi
printf '%s\n' "$warnings" > /run/prefill-watch.txt
