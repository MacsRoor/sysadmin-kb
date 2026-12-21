---
slug: dns-debugging
section: network
kind: cheatsheet
severity: medium
title: Діагностика DNS — dig, resolvectl, трасування делегування
summary: Як зрозуміти, хто бреше — локальний резолвер, кеш, авторитетний сервер чи делегування.
tags: dns, dig, systemd-resolved, network
---
## Базові запити

```bash
dig example.com +short
dig example.com A AAAA MX TXT +noall +answer
dig @1.1.1.1 example.com              # обійти локальний резолвер
dig @ns1.example.com example.com      # спитати авторитетний сервер напряму
dig -x 203.0.113.10 +short            # зворотний запис (PTR)
dig example.com +trace                # повний шлях від root-серверів
```

## Хто резолвить на цьому сервері

```bash
resolvectl status                      # DNS-сервери по інтерфейсах (systemd-resolved)
resolvectl query example.com
sudo resolvectl flush-caches
cat /etc/resolv.conf                   # 127.0.0.53 = systemd-resolved stub
getent hosts example.com               # як резолвить сама система (з /etc/hosts і nsswitch)
```

## Типові симптоми

- **`dig` працює, а програма — ні**: перевірте `/etc/hosts` і `/etc/nsswitch.conf` через `getent`.
- **Різні відповіді від різних резолверів**: зміна ще не поширилась — дивіться TTL у відповіді.
- **`SERVFAIL`**: часто зламаний DNSSEC. Перевірте `dig example.com +cd` (без валідації) — якщо так працює, проблема в підписах.
- **NXDOMAIN для піддомену**: перевірте NS-делегування через `+trace`.

## Перевірка поширення

```bash
for ns in 1.1.1.1 8.8.8.8 9.9.9.9; do echo -n "$ns: "; dig @$ns example.com +short; done
```
