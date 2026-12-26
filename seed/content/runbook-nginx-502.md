---
slug: runbook-nginx-502
section: troubleshooting
kind: runbook
severity: high
title: 502 Bad Gateway у Nginx
summary: Nginx живий, а бекенд — ні. Знаходимо, що саме між ними зламалось — процес, сокет, таймаут чи ліміти.
tags: nginx, http, php-fpm, incident
---
502 означає: nginx не отримав валідної відповіді від upstream. Сам nginx здебільшого в порядку — шукайте бекенд.

<!-- steps -->
### Підтвердити симптом і масштаб
Усі URL чи окремі? Усі сервери за балансувальником чи один?
```bash
curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://{{domain|example.com}}/health
```

### Прочитати error.log nginx
Тут написано справжню причину: `connect() failed (111: Connection refused)`, `No such file or directory` (сокет), `upstream timed out`, `upstream prematurely closed`.
```bash
sudo tail -50 /var/log/nginx/error.log
```

### Перевірити, що бекенд запущений
```bash
systemctl status {{backend|php8.3-fpm}} || docker ps --filter name={{container|app}}
```

### Перевірити адресу upstream
Збігається з тим, де реально слухає бекенд? Права на unix-сокет мають дозволяти користувачу nginx (`www-data`) читати.
```bash
sudo nginx -T | grep -A3 -E 'upstream|proxy_pass|fastcgi_pass'; ss -tlnp; ls -l /run/php/
```

### Звернутися до бекенду напряму, оминаючи nginx
```bash
curl -sv http://127.0.0.1:{{backend_port|8080}}/health
```

### Перевірити вичерпання воркерів
`server reached pm.max_children` у логах php-fpm або черга запитів у застосунку.
```bash
sudo grep -i 'max_children' /var/log/php*-fpm.log | tail; ps --no-headers -C php-fpm8.3 | wc -l
```

### Перевірити OOM і ресурси
Бекенд міг бути вбитий OOM killer.
```bash
dmesg -T | grep -iE 'killed process|out of memory' | tail
```

### Виправити та перезапустити бекенд
Після правки конфігу — перевірка синтаксису і м'який reload.
```bash
sudo nginx -t && sudo systemctl reload nginx; sudo systemctl restart {{backend|php8.3-fpm}}
```

### Переконатися, що 502 зникли
```bash
sudo tail -f /var/log/nginx/access.log | awk '$9 == 502'
```
