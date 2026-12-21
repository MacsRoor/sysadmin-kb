---
slug: runbook-high-load
section: troubleshooting
kind: runbook
severity: high
title: Високий load average, сервер «гальмує»
summary: Розібратися, що саме перевантажене — CPU, диск, пам'ять чи заблоковані процеси — і зняти навантаження.
tags: performance, cpu, io, incident
---
Load average рахує не лише процеси на CPU, а й ті, що чекають на диск (стан D). Тому високий LA при низькому %CPU — майже завжди IO.

<!-- steps -->
### Зафіксувати картину
```bash
uptime; nproc; vmstat 1 5
```

### CPU чи IO?
Високі `us/sy` — CPU. Високий `wa` і процеси в стані D — диск.
```bash
top -bn1 | head -20; ps -eo state,pid,cmd | awk '$1=="D"'
```

### Хто їсть CPU
```bash
pidstat -u 1 5 | sort -k8 -nr | head
```

### Хто навантажує диск
```bash
iostat -xz 1 3; sudo iotop -oPa -d 2 -n 5
```

### Чи не свопиться система
```bash
free -m; vmstat 1 3 | awk '{print $7, $8}'
```

### Перевірити ядро на OOM, помилки дисків
```bash
dmesg -T | tail -40
```

### Знизити навантаження
Знизити пріоритет або обмежити «важкий» процес, поставити на паузу крон-задачі/бекапи.
```bash
sudo renice +15 -p PID; sudo ionice -c3 -p PID
```

### Записати причину і поставити алерти
Зберегти виводи команд у тікет, додати алерт на LA і `iowait`.
