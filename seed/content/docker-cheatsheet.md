---
slug: docker-cheatsheet
section: docker
kind: cheatsheet
severity: info
title: Docker — команди на кожен день
summary: Контейнери, логи, exec, інспекція, мережі та ресурси одним списком.
tags: docker, containers
---
## Контейнери

```bash
docker ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
docker logs -f --tail 100 app
docker logs --since 10m app 2>&1 | grep -i error
docker exec -it app sh                          # або bash
docker inspect app --format '{{.State.Status}} {{.State.ExitCode}} {{.RestartCount}}'
docker inspect app --format '{{json .NetworkSettings.Networks}}'
docker stats --no-stream                        # CPU/RAM усіх контейнерів
docker top app
```

## Образи

```bash
docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}'
docker history --no-trunc image:tag            # з чого складається образ
docker pull image:tag && docker compose up -d   # оновлення
```

## Мережі й томи

```bash
docker network ls
docker network inspect bridge
docker volume ls
docker run --rm -v myvol:/data alpine ls -la /data   # заглянути в том
```

## Compose

```bash
docker compose ps
docker compose logs -f api
docker compose config            # фінальний конфіг з підставленими змінними
docker compose up -d --remove-orphans
docker compose pull && docker compose up -d
```
