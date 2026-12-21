---
slug: runbook-disk-full
section: troubleshooting
kind: runbook
severity: high
title: Закінчилось місце на диску (No space left on device)
summary: Звільнити місце швидко і безпечно, не зламавши сервіси, а потім прибрати причину.
tags: disk, linux, incident
---
Ціль першої години — повернути хоча б 10–15% вільного місця, щоб сервіси й журнали ожили. Не видаляйте наосліп файли БД.

<!-- steps -->
### Визначити, яка ФС заповнена і чим — місцем чи inode
```bash
df -hT; df -i
```

### Знайти найбільші каталоги
```bash
sudo du -xh --max-depth=2 / 2>/dev/null | sort -h | tail -25
```

### Перевірити видалені, але відкриті файли
Типово — величезний лог, який видалили, а процес досі в нього пише.
```bash
sudo lsof -nP +L1 | grep -i deleted
```

### Обрізати журнали systemd
```bash
sudo journalctl --vacuum-size=300M
```

### Прибрати старі логи та ротовані архіви
```bash
sudo find /var/log -type f \( -name '*.gz' -o -name '*.[0-9]' \) -mtime +7 -print -delete
```

### Почистити Docker (якщо є)
Без `--volumes`!
```bash
docker system df; docker image prune -a --filter until=168h -f; docker builder prune -f
```

### Почистити кеш пакетів
```bash
sudo apt clean 2>/dev/null || sudo dnf clean all
```

### Перезапустити сервіси, що впали через брак місця
```bash
systemctl --failed
```

### Прибрати причину
Налаштувати logrotate / ротацію Docker-логів, алерт на 80% заповнення, при потребі — розширити диск.
