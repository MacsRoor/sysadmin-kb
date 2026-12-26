---
slug: tls-cert-check
section: security
kind: cheatsheet
severity: medium
title: TLS-сертифікати — перевірка терміну, ланцюжка та SAN
summary: openssl-команди (домен і порт підставляються з панелі змінних), щоб дізнатися, коли закінчиться сертифікат, чи повний ланцюжок і чи збігається ключ.
tags: tls, openssl, certbot, security
---
## Віддалений сервер

```bash
echo | openssl s_client -connect {{domain|example.com}}:{{port|443}} -servername {{domain|example.com}} 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates -ext subjectAltName
# Скільки днів лишилось:
echo | openssl s_client -connect {{domain|example.com}}:{{port|443}} -servername {{domain|example.com}} 2>/dev/null \
  | openssl x509 -noout -enddate | cut -d= -f2 | xargs -I{} date -d "{}" +%s \
  | awk -v now="$(date +%s)" '{print int(($1-now)/86400) " днів"}'
# Чи віддає сервер проміжні сертифікати:
openssl s_client -connect {{domain|example.com}}:{{port|443}} -servername {{domain|example.com}} -showcerts </dev/null | grep -c 'BEGIN CERT'
```

## Локальні файли

```bash
openssl x509 -in cert.pem -noout -dates -subject
openssl x509 -noout -modulus -in cert.pem | sha256sum   # має збігтися з ключем:
openssl rsa  -noout -modulus -in key.pem  | sha256sum
openssl verify -CAfile chain.pem cert.pem
```

## Let's Encrypt

```bash
sudo certbot certificates
sudo certbot renew --dry-run
systemctl list-timers | grep certbot
```
