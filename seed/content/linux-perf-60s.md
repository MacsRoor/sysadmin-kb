---
slug: linux-perf-60s
section: linux
kind: cheatsheet
severity: medium
title: Аналіз продуктивності за 60 секунд
summary: Десять команд, які за хвилину показують, де вузьке місце — CPU, пам'ять, диск чи мережа.
tags: performance, linux, cpu, memory, io
---
Класичний підхід: спершу ширина картини, потім глибина. Виконуйте по черзі:

```bash
uptime                      # load average за 1/5/15 хв — росте чи падає?
dmesg -T | tail -20         # OOM killer, помилки дисків, drop пакетів
vmstat 1 5                  # r (черга CPU), si/so (swap), wa (очікування IO)
mpstat -P ALL 1 3           # нерівномірне завантаження ядер
pidstat 1 3                 # хто саме їсть CPU
iostat -xz 1 3              # %util і await по дисках
free -m                     # available, а не free!
sar -n DEV 1 3              # трафік по інтерфейсах
sar -n TCP,ETCP 1 3         # retransmits = проблеми в мережі
top -o %MEM                 # або htop
```

## Як читати

- **load average > кількості ядер** і високий `r` у vmstat — бракує CPU.
- **високий `wa`** і `%util` близько 100% в iostat — диск не встигає.
- **ненульові `si/so`** — система свопиться, бракує RAM.
- **`available` у free майже 0** і записи `Out of memory` у dmesg — OOM.

> Пакети: `sysstat` (mpstat, pidstat, iostat, sar). На Debian/Ubuntu: `apt install sysstat`.
