---
slug: systemd-service-template
section: linux
kind: article
severity: low
title: Власний systemd-сервіс і таймер замість cron
summary: Шаблон юніта з автоперезапуском, обмеженнями ресурсів і sandboxing, плюс timer для періодичних задач.
tags: systemd, cron, linux, hardening
---
## Сервіс

Файл `/etc/systemd/system/myapp.service`:

```ini
[Unit]
Description=My App API
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=myapp
Group=myapp
WorkingDirectory=/opt/myapp
EnvironmentFile=-/etc/myapp/env
ExecStart=/opt/myapp/bin/server --port 8080
Restart=on-failure
RestartSec=5s
# Ліміти ресурсів
MemoryMax=512M
CPUQuota=150%
# Sandboxing
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/var/lib/myapp

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemd-analyze verify /etc/systemd/system/myapp.service
sudo systemctl daemon-reload && sudo systemctl enable --now myapp
systemd-analyze security myapp       # оцінка ізоляції (менше = краще)
```

## Таймер замість cron

`/etc/systemd/system/backup.service` — `Type=oneshot` з `ExecStart=/usr/local/bin/backup.sh`, а таймер:

```ini
[Unit]
Description=Nightly backup

[Timer]
OnCalendar=*-*-* 03:15:00
RandomizedDelaySec=10m
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl enable --now backup.timer
systemctl list-timers --all
systemd-analyze calendar "Mon..Fri 09:00"   # перевірити вираз OnCalendar
```

`Persistent=true` запускає пропущене завдання, якщо сервер був вимкнений у потрібний час — те, чого не вміє класичний cron.
