---
slug: runbook-ssh-unreachable
section: troubleshooting
kind: runbook
severity: critical
title: Сервер не відповідає по SSH
summary: Від «чи він взагалі живий» до консолі провайдера — у порядку від найдешевших перевірок до найдорожчих.
tags: ssh, network, incident
---
Вкажіть хост, користувача й порт у панелі змінних — вони підставляться в усі команди. Рухайтеся зверху вниз і ставте галочки. Кожен крок або звужує причину, або повертає доступ. Фіксуйте час початку інциденту — таймер нижче.

<!-- steps -->
### Перевірити, чи хост живий у мережі
Немає ping — ще не означає, що хост лежить (ICMP може бути закритий). Дивіться на кілька сигналів.
```bash
ping -c 3 {{host|server.example.com}}; nc -zv -w 3 {{host|server.example.com}} {{ssh_port|22}}; nc -zv -w 3 {{host|server.example.com}} 443
```

### Подивитися, де губляться пакети
Якщо втрати починаються на проміжному хопі провайдера — це не ваш сервер.
```bash
mtr -rwzc 30 {{host|server.example.com}}
```

### Детальний лог SSH-клієнта
`Connection refused` — sshd не слухає; `timed out` — firewall/маршрут; `Permission denied` — ключі/користувач; зависання після `KEX` — MTU або перевантаження.
```bash
ssh -vvv -o ConnectTimeout=10 -p {{ssh_port|22}} {{user|admin}}@{{host|server.example.com}}
```

### Спробувати інший шлях
Інший користувач/ключ, вхід через бастіон або з іншої мережі — щоб виключити fail2ban чи блокування вашої IP.
```bash
ssh -J {{bastion|bastion.example.com}} -p {{ssh_port|22}} {{user|admin}}@{{host|server.example.com}}
```

### Відкрити консоль провайдера (out-of-band)
VNC/serial console у панелі хостера, iDRAC/iLO/IPMI для заліза. Перевірте: чи завантажилась ОС, чи немає kernel panic, чи не зупинилось на fsck.

### Через консоль: перевірити sshd і порт
```bash
systemctl status ssh; ss -tlnp | grep ':{{ssh_port|22}}'; sshd -t
```

### Через консоль: перевірити firewall і fail2ban
Часта причина — щойно застосовані правила nftables/ufw або бан вашої IP.
```bash
nft list ruleset | head -50; fail2ban-client status sshd
```

### Через консоль: ресурси
Повний диск, вичерпана пам'ять або тисячі процесів роблять sshd невідповідальним.
```bash
df -h /; free -m; uptime; dmesg -T | tail -30
```

### Повернути доступ і зафіксувати причину
Після відновлення — запишіть корінну причину та час відновлення, налаштуйте моніторинг доступності порту 22.
