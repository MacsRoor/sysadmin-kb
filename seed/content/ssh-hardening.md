---
slug: ssh-hardening
section: security
kind: article
severity: high
title: Hardening SSH-сервера
summary: Лише ключі, без root, сучасна криптографія, обмеження користувачів — і перевірка конфігу до перезапуску.
tags: ssh, hardening, security
---
> Не закривайте поточну сесію, доки не перевірите вхід у **новому** терміналі.

## /etc/ssh/sshd_config.d/10-hardening.conf

```ini
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
PermitEmptyPasswords no
MaxAuthTries 3
LoginGraceTime 20
ClientAliveInterval 300
ClientAliveCountMax 2
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
AllowGroups ssh-users
KexAlgorithms sntrup761x25519-sha512@openssh.com,curve25519-sha256
Ciphers chacha20-poly1305@openssh.com,aes256-gcm@openssh.com,aes128-gcm@openssh.com
MACs hmac-sha2-512-etm@openssh.com,hmac-sha2-256-etm@openssh.com
```

## Застосування

```bash
sudo groupadd -f ssh-users && sudo usermod -aG ssh-users "$USER"
sudo sshd -t                          # перевірка синтаксису — обов'язково!
sudo sshd -T | grep -Ei 'permitroot|password|allowgroups'   # фактичні значення
sudo systemctl reload ssh             # на RHEL: sshd
```

## Перевірка ззовні

```bash
ssh -o PreferredAuthentications=password -o PubkeyAuthentication=no user@host   # має відмовити
ssh -vv user@host 2>&1 | grep -i 'kex: algorithm'
```

Порада: зміна порту з 22 зменшує шум у логах, але не замінює ключі й fail2ban.
