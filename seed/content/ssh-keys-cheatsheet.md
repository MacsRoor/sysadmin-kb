---
slug: ssh-keys-cheatsheet
section: security
kind: cheatsheet
severity: info
title: SSH-ключі, agent, ~/.ssh/config і jump-хости
summary: Генерація ed25519, розгортання ключів, зручний конфіг клієнта та доступ через бастіон.
tags: ssh, keys, security
---
## Ключі

```bash
ssh-keygen -t ed25519 -a 100 -C "admin@laptop-2026"
ssh-copy-id -i ~/.ssh/id_ed25519.pub admin@server
ssh-keygen -lf ~/.ssh/id_ed25519.pub            # відбиток
ssh-keygen -R server.example.com                # прибрати старий host key після перевстановлення
chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys
```

## Agent

```bash
eval "$(ssh-agent -s)"
ssh-add -t 8h ~/.ssh/id_ed25519      # ключ живе в агенті 8 годин
ssh-add -l
```

## ~/.ssh/config

```ini
Host bastion
  HostName bastion.example.com
  User admin
  IdentityFile ~/.ssh/id_ed25519

Host db-*
  User admin
  ProxyJump bastion

Host *
  ServerAliveInterval 30
  ControlMaster auto
  ControlPath ~/.ssh/cm-%r@%h:%p
  ControlPersist 10m
```

## Тунелі

```bash
ssh -J bastion admin@10.0.0.20                 # разовий jump
ssh -L 5433:127.0.0.1:5432 db-01               # локальний 5433 -> PostgreSQL на db-01
ssh -D 1080 bastion                            # SOCKS-проксі
```

## Обмежений ключ для автоматизації (authorized_keys)

```bash
from="10.0.0.5",command="/usr/local/bin/backup-receive",no-pty,no-port-forwarding ssh-ed25519 AAAA... backup@ci
```
