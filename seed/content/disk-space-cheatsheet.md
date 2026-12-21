---
slug: disk-space-cheatsheet
section: linux
kind: cheatsheet
severity: medium
title: Куди подівся диск — du, df, inode та видалені файли
summary: Швидко знайти, що з'їло місце, включно з видаленими, але відкритими файлами та вичерпаними inode.
tags: disk, linux, storage
---
```bash
df -hT                                    # заповненість файлових систем
df -i                                     # inode! 100% IUse% = "No space left", хоча місце є
sudo du -xh --max-depth=1 / | sort -h     # найбільші каталоги в межах однієї ФС
sudo du -xh /var --max-depth=2 | sort -h | tail -20
sudo ncdu -x /                            # інтерактивно (apt install ncdu)
```

## Файл видалили, а місце не звільнилось

Процес досі тримає дескриптор:

```bash
sudo lsof -nP +L1 | grep -i deleted
# звільнити без рестарту процесу — обнулити файл через дескриптор:
sudo truncate -s 0 /proc/<PID>/fd/<FD>
```

## Типові пожирачі місця

```bash
sudo journalctl --disk-usage
sudo find /var/log -type f -size +100M -exec ls -lh {} \;
docker system df
sudo apt clean                           # кеш пакетів Debian/Ubuntu
sudo find /tmp -type f -mtime +7 -delete
```
