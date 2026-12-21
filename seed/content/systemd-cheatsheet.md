---
slug: systemd-cheatsheet
section: linux
kind: cheatsheet
severity: info
title: systemctl та journalctl — щоденна шпаргалка
summary: Керування сервісами, автозапуск, журнали з фільтрами за часом, юнітом і пріоритетом.
tags: systemd, journalctl, linux
---
## Сервіси

```bash
systemctl status nginx              # стан, PID, останні рядки журналу
systemctl restart nginx             # перезапуск
systemctl reload nginx              # перечитати конфіг без розриву з'єднань
systemctl enable --now nginx        # автозапуск + старт одразу
systemctl disable --now nginx
systemctl is-active nginx; systemctl is-enabled nginx
```

## Що зламалося

```bash
systemctl --failed                  # усі юніти у стані failed
systemctl list-units --type=service --state=running
systemctl cat nginx                 # фактичний юніт з усіма drop-in
systemctl show nginx -p Restart -p MainPID -p ExecMainStatus
systemctl reset-failed              # прибрати failed-статуси після фіксу
```

## Журнали

```bash
journalctl -u nginx -f                       # хвіст журналу сервісу
journalctl -u nginx --since "15 min ago"
journalctl -u nginx -b -p err                # з поточного завантаження, лише помилки
journalctl -k -b -1                          # ядро з ПОПЕРЕДНЬОГО завантаження (після краху)
journalctl _PID=1234
journalctl --disk-usage
sudo journalctl --vacuum-size=500M           # обрізати журнал до 500 МБ
```

> Пріоритети `-p`: emerg(0) alert(1) crit(2) err(3) warning(4) notice(5) info(6) debug(7). `-p err` показує 0–3.

## Перевизначення без редагування пакетного юніта

```bash
sudo systemctl edit nginx    # створює /etc/systemd/system/nginx.service.d/override.conf
sudo systemctl daemon-reload
```
