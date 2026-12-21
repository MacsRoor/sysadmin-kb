---
slug: compose-production-template
section: docker
kind: article
severity: medium
title: Шаблон docker-compose для продакшену
summary: Healthcheck, ліміти ресурсів, ротація логів, non-root, read-only FS і секрети поза образом.
tags: docker, compose, hardening
---
```yaml
services:
  api:
    image: registry.example.com/api:1.4.2      # фіксований тег, не latest
    restart: unless-stopped
    user: "10001:10001"
    read_only: true
    tmpfs:
      - /tmp
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
    env_file: .env                              # не комітити в git
    ports:
      - "127.0.0.1:8080:8080"                   # лише локально, назовні — через reverse proxy
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s
    deploy:
      resources:
        limits:
          cpus: "1.0"
          memory: 512M
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    depends_on:
      db:
        condition: service_healthy

  db:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
    secrets: [db_password]
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 10s
      retries: 5

secrets:
  db_password:
    file: ./secrets/db_password.txt

volumes:
  pgdata:
```

## Чому так

- **`127.0.0.1:8080`** — Docker обходить ufw/nftables для опублікованих портів. Публікуйте на localhost.
- **Ротація логів** — без неї json-логи рано чи пізно заповнять диск.
- **`depends_on: condition: service_healthy`** — API не стартує, поки БД не готова.

```bash
docker compose config --quiet && echo OK
```
