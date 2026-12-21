---
slug: nftables-baseline
section: network
kind: article
severity: high
title: Базовий firewall на nftables із захистом від самоблокування
summary: Політика drop за замовчуванням, SSH лише з довірених мереж, веб для всіх — і автоматичний відкат, якщо ви втратили доступ.
tags: nftables, firewall, ssh, network
---
> Перед застосуванням будь-яких правил на віддаленому сервері заплануйте відкат. Нижче — як.

## /etc/nftables.conf

```nft
#!/usr/sbin/nft -f
flush ruleset

define ADMIN_NETS = { 10.0.0.0/24, 192.0.2.10 }

table inet filter {
  set blocklist {
    type ipv4_addr
    flags timeout
  }

  chain input {
    type filter hook input priority 0; policy drop;

    ct state established,related accept
    ct state invalid drop
    iif lo accept
    ip saddr @blocklist drop

    meta l4proto { icmp, ipv6-icmp } accept
    tcp dport 22 ip saddr $ADMIN_NETS ct state new limit rate 10/minute accept
    tcp dport { 80, 443 } accept

    log prefix "nft-drop: " level info limit rate 5/second
  }

  chain forward {
    type filter hook forward priority 0; policy drop;
  }

  chain output {
    type filter hook output priority 0; policy accept;
  }
}
```

## Безпечне застосування з автовідкатом

```bash
sudo nft -c -f /etc/nftables.conf                 # лише перевірка синтаксису
{ echo 'flush ruleset'; sudo nft list ruleset; } | sudo tee /root/nft-backup.conf >/dev/null   # бекап, що повністю замінює правила
# якщо за 5 хв не скасуєте — правила повернуться:
echo "nft -f /root/nft-backup.conf" | sudo at now + 5 minutes
sudo nft -f /etc/nftables.conf
# перевірте НОВЕ SSH-з'єднання з іншого терміналу, потім скасуйте відкат:
sudo atq && sudo atrm <JOB_ID>
sudo systemctl enable nftables
```

## Корисне

```bash
sudo nft list ruleset
sudo nft add element inet filter blocklist { 203.0.113.5 timeout 1h }
sudo nft -a list chain inet filter input           # номери handle для видалення правил
```
