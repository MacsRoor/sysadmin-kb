---
slug: docker-disk-cleanup
section: docker
kind: cheatsheet
severity: medium
title: Docker з'їв диск — безпечне прибирання
summary: Що саме займає місце, як чистити без втрати даних і як не допустити повторення.
tags: docker, disk, cleanup
---
## Що займає місце

```bash
docker system df -v
sudo du -sh /var/lib/docker/* | sort -h
sudo find /var/lib/docker/containers -name '*-json.log' -size +100M -exec ls -lh {} \;
```

## Від безпечного до радикального

```bash
docker image prune                 # лише dangling-образи (<none>)
docker container prune             # зупинені контейнери
docker builder prune --keep-storage 5GB
docker image prune -a --filter "until=168h"   # невикористані образи, старші за 7 днів
```

> `docker system prune -a --volumes` видаляє і **невикористані томи** — тобто, можливо, дані БД зупиненого контейнера. Не запускайте це на продакшені навмання.

## Величезний лог контейнера

```bash
sudo truncate -s 0 $(docker inspect --format='{{.LogPath}}' app)
```

Назавжди — ротація в `/etc/docker/daemon.json` (діє для нових контейнерів):

```json
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
```

```bash
sudo systemctl restart docker
```
