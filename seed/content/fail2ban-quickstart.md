---
slug: fail2ban-quickstart
section: security
kind: article
severity: medium
title: fail2ban для SSH і nginx за 5 хвилин
summary: Мінімальний jail.local, бан із прогресивним часом і команди для розбану колеги, який помилився паролем.
tags: fail2ban, ssh, nginx, security
---
```bash
sudo apt install fail2ban
```

## /etc/fail2ban/jail.local

```ini
[DEFAULT]
bantime = 1h
bantime.increment = true
bantime.maxtime = 1w
findtime = 10m
maxretry = 5
ignoreip = 127.0.0.1/8 ::1 10.0.0.0/24
backend = systemd
banaction = nftables-multiport

[sshd]
enabled = true

[nginx-limit-req]
enabled = true
logpath = /var/log/nginx/error.log
backend = auto
```

```bash
sudo systemctl enable --now fail2ban
sudo fail2ban-client status
sudo fail2ban-client status sshd
sudo fail2ban-client set sshd unbanip 198.51.100.7
sudo fail2ban-regex /var/log/nginx/error.log /etc/fail2ban/filter.d/nginx-limit-req.conf
```

> `ignoreip` — завжди додавайте адмінські мережі, інакше одного дня забаните себе.
