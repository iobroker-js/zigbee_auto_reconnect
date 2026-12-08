# ioBroker Zigbee Auto-Reconnect

JavaScript for the ioBroker JavaScript adapter (`javascript.0`) that automatically restarts one or more Zigbee adapter instances when the connection to the coordinator is lost.

## Features

- Monitors `<instance>.info.connection` (event-based, no polling)
- Grace period after the first disconnect to ignore short glitches
- Retry limit with error log, no endless restart loop
- No restart of manually disabled instances (`common.enabled`)
- Multiple Zigbee instances, separate counter and timer per instance
- Selectable restart method: `setObject` or `exec`
- Optional reachability check of the coordinator (TCP or ping): no attempts are used up while the network is down, restart happens right after it is back
- Optional notification via Telegram or email when all reconnect attempts failed (once per outage)
- Counter reset and timer cleanup on reconnect and in `onStop()`

## Requirements

ioBroker with JavaScript adapter (`javascript.0`). Enable the option matching your restart method in  
Admin → Instances → javascript.0 → Main settings:

| `RESTART_METHOD` | Required option            | Security                                                        |
|------------------|----------------------------|-----------------------------------------------------------------|
| `setObject`      | Allow command `setObject`  | Safer, stays inside ioBroker (recommended)                      |
| `exec`           | Allow command `exec`       | Arbitrary shell commands as the `iobroker` user, more far-reaching |

| `REACHABILITY_CHECK` | Required option                                            |
|----------------------|------------------------------------------------------------|
| `tcp`                | Add built-in module `net` to the allowed built-in modules (no `exec` needed, preferred) |
| `ping`               | Allow command `exec`                                       |

For notifications the matching adapter (e.g. `telegram.0` or `email.0`) must be installed and configured.

## Built-in reconnect of the Zigbee adapter

For network coordinators the Zigbee adapter already tries to reconnect on its own after a connection loss (fixed delay, not disableable). It only restarts the Zigbee subsystem, not the instance, and is triggered only when Zigbee-Herdsman reports the connection loss (not on loss of single devices). The TCP-level reconnect has to succeed first, then the subsystem is restarted.

This script only steps in when `info.connection` stays `false`. Set `INITIAL_DELAY_SEC` high enough (e.g. 60-120 s) so the adapter can recover from short network glitches on its own before the instance is restarted.

## Installation

1. Create a new script in the JavaScript adapter (type: JavaScript).
2. Paste the content of `zigbee_auto_reconnect.js`.
3. Adjust the configuration block at the top.
4. Save and start the script.

## Configuration

| Variable            | Default                          | Description                                              |
|---------------------|----------------------------------|----------------------------------------------------------|
| `ZIGBEE_INSTANCES`  | `['zigbee.0']`                   | Instances to monitor, e.g. `['zigbee.0', 'zigbee.1']`    |
| `RESTART_METHOD`    | `'setObject'`                    | `'setObject'` or `'exec'`                                |
| `EXEC_COMMAND`      | `'iobroker restart {instance}'`  | Command for `exec`, `{instance}` is replaced             |
| `MAX_RETRIES`       | `3`                              | Max. restart attempts per instance                       |
| `RESTART_DELAY_SEC` | `30`                             | Wait time between attempts                               |
| `INITIAL_DELAY_SEC` | `10`                             | Grace period after the first disconnect                  |
| `REACHABILITY_CHECK`        | `'off'`                  | `'off'`, `'tcp'` or `'ping'`                             |
| `COORDINATOR_HOSTS`         | `{}`                     | Host/port per instance, e.g. `{'zigbee.0': {host: '192.168.1.50', port: 6638}}`; empty = read from adapter config (`tcp://host:port`) |
| `REACHABILITY_INTERVAL_SEC` | `15`                     | Repeat interval while the coordinator is unreachable     |
| `REACHABILITY_TIMEOUT_SEC`  | `3`                      | Timeout per check                                        |
| `REACHABILITY_MAX_WAIT_SEC` | `3600`                   | Max. wait for reachability, `0` = unlimited              |
| `NOTIFY_METHOD`            | `'none'`                  | `'none'`, `'telegram'` or `'email'`                      |
| `NOTIFY_TELEGRAM_INSTANCE` | `'telegram.0'`            | Telegram adapter instance                                |
| `NOTIFY_TELEGRAM_USER`     | `''`                      | Recipient user name, empty = all                         |
| `NOTIFY_EMAIL_INSTANCE`    | `'email.0'`               | Email adapter instance                                   |
| `NOTIFY_EMAIL_TO`          | `''`                      | Recipient, empty = adapter default                       |
| `NOTIFY_EMAIL_SUBJECT`     | `'ioBroker: Zigbee-Reconnect fehlgeschlagen'` | Email subject                        |
| `NOTIFY_ON_REACHABLE`      | `true`                    | Notify when the coordinator is reachable again (needs reachability check) |
| `NOTIFY_ON_RESTART`        | `true`                    | Notify when an adapter restart was performed (per attempt) |

## How it works

1. `info.connection` changes to `false` → grace period starts (`INITIAL_DELAY_SEC`).
2. After the timer: if still disconnected and the instance is enabled, the coordinator reachability is checked (if configured). While it is unreachable, no attempt is used up and the check is repeated. Once reachable, the counter is increased and the instance is restarted.
3. A follow-up check is scheduled (`RESTART_DELAY_SEC`) until the connection is back or `MAX_RETRIES` is reached.
4. At the limit an error is logged, a notification is sent (if configured, once per outage) and no further restarts are made.
5. `info.connection` changes to `true` → timers cleared, counter reset.

The script relies on the adapter setting `info.connection` to `false`. A hanging coordinator with an open port is not detected.

## License
(CC) BY-NC-SA – Speefak

---

This script was created and published free of charge for the open source community. If you find it useful and would like to support future development, consider making a small donation:

```
Bitcoin (BTC): 33AXe8Z8XBuGKx9eHHmGnvbawrNYjSgDcM

Ethereum (ETH): 0xa61d178EA84C2200A8617b51B4bCf98F87ff59Ff

Solana (SOL): BDf5EgsN8fRUicYzeM8cuaNhL7zdty2qsEj2mC2jA4Fm

Ripple (XRP): rLHzPsX6oXkzU2qL12kHCH8G8cnZv1rBJh

Cardano (ADA): addr1q8anur2wvvc6pv3cpp30vv05makyra8huh0lk0yhdk6hcnlrzr27g03klu862usxqsru794d03gzkk8n86ta34n85z0svn5ams   

USTether (USDT): 0xa61d178EA84C2200A8617b51B4bCf98F87ff59Ff

```

Thank you for your support! 🙏
