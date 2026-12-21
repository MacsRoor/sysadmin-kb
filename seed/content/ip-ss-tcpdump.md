---
slug: ip-ss-tcpdump
section: network
kind: cheatsheet
severity: info
title: ip, ss, tcpdump — сучасна мережева шпаргалка
summary: Інтерфейси, маршрути, слухаючі порти та захоплення трафіку без застарілих ifconfig і netstat.
tags: network, iproute2, ss, tcpdump
---
## Інтерфейси та маршрути

```bash
ip -br a                         # коротко: інтерфейс, стан, адреси
ip -br link
ip r                             # таблиця маршрутизації
ip r get 8.8.8.8                 # яким маршрутом і з якої адреси піде пакет
ip neigh                         # ARP/NDP-таблиця
ip -s link show eth0             # лічильники помилок і drop
```

## Сокети

```bash
ss -tulpn                        # хто слухає TCP/UDP-порти (з процесами)
ss -tn state established '( dport = :443 or sport = :443 )'
ss -s                            # зведення: скільки TIME-WAIT, ESTAB
ss -tnp | grep 5432              # підключення до PostgreSQL
```

## Перевірка доступності

```bash
nc -zv 10.0.0.5 5432             # чи відкритий порт
curl -sv -o /dev/null https://example.com    # TLS + HTTP-заголовки
mtr -rwzc 50 8.8.8.8             # втрати по хопах
```

## tcpdump

```bash
sudo tcpdump -ni eth0 port 53                     # DNS
sudo tcpdump -ni any host 10.0.0.5 and port 443
sudo tcpdump -ni eth0 'tcp[tcpflags] & (tcp-syn|tcp-rst) != 0'   # SYN/RST
sudo tcpdump -ni eth0 -w /tmp/cap.pcap -c 10000   # у файл для Wireshark
```
