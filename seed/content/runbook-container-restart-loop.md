---
slug: runbook-container-restart-loop
section: docker
kind: runbook
severity: medium
title: Контейнер постійно перезапускається
summary: Restarting (1) / CrashLoop — читаємо exit code, логи і healthcheck, щоб знайти причину.
tags: docker, containers, incident
---
Exit code — головна підказка: `137` — вбито (часто OOM), `139` — segfault, `1` — помилка застосунку, `126/127` — неправильна команда або файл.

<!-- steps -->
### Подивитися статус і exit code
```bash
docker ps -a --filter name=app; docker inspect app --format 'exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}'
```

### Прочитати логи останнього запуску
```bash
docker logs --tail 100 app
```

### Перевірити OOM
Якщо `OOMKilled=true` — підніміть ліміт пам'яті або знайдіть витік.
```bash
docker stats --no-stream app; dmesg -T | grep -i oom | tail
```

### Перевірити healthcheck
Невдалий healthcheck з оркестратором теж призводить до рестартів.
```bash
docker inspect app --format '{{json .State.Health}}'
```

### Перевірити змінні оточення й томи
Бракує змінної, неправильний шлях або права на том — типові причини exit 1.
```bash
docker inspect app --format '{{json .Config.Env}}'; docker inspect app --format '{{json .Mounts}}'
```

### Запустити образ вручну з оболонкою
```bash
docker run --rm -it --entrypoint sh IMAGE:TAG
```

### Виправити й перезапустити
```bash
docker compose up -d app && docker compose logs -f app
```
