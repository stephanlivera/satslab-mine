# Block Miner — VPS Deploy Plan

**Target host:** `https://mine.satslab.cc` on `root@5.75.164.106` (Fedora 45, Caddy)
**Source repo:** `https://github.com/stephanlivera/satslab-mine` (`main`)
**Hub repo:** `https://github.com/stephanlivera/satslab-hub` (prepared on branch `add-mine-card` from `d0deebe`, not pushed to `main`)
**Status:** Plan only — do NOT execute until Stephan explicitly approves deployment.

---

## 1. Pre-deploy backup
Confirm current Caddyfile SHA (`b2bbfe46a73473a310afff624e667240a4b64af0716cd99ce1db61f90336898b`) and back up before any edits:
```bash
sha256sum /etc/caddy/Caddyfile
cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%F-%H%M)"
```

## 2. Dedicated system user, checkout & log directory
Mirror `satslab-hodl` / `satslab-race`:
```bash
useradd --system --home-dir /var/www/satslab-mine --shell /sbin/nologin --comment "SatsLab Block Miner" satslab-mine
install -d -o satslab-mine -g satslab-mine -m 0755 /var/www/satslab-mine /var/log/satslab-mine
sudo -u satslab-mine git clone --branch main --single-branch https://github.com/stephanlivera/satslab-mine.git /var/www/satslab-mine
```

## 3. Auto-pull script & systemd timer (offset to :55)
Timer schedule is offset from existing 6-hourly pulls (`tiny-tap` `:15`, `race` `:25`, `hub` `:35`, `hodl` `:45`):
- `00:55 / 06:55 / 12:55 / 18:55 UTC` (`04:55 / 10:55 / 16:55 / 22:55 GST`).

### `/usr/local/bin/satslab-mine-pull` (mode `0755`)
```bash
#!/bin/bash
# Fast-forward /var/www/satslab-mine from origin/main. Never push, never reset.
set -euo pipefail

ROOT=/var/www/satslab-mine
cd "$ROOT"
export GIT_TERMINAL_PROMPT=0

if [[ -n "$(git status --porcelain)" ]]; then
  echo "dirty working tree; refusing to pull"
  git status --short
  exit 1
fi

branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$branch" != "main" ]]; then
  echo "on $branch, not main; refusing to pull"
  exit 1
fi

before="$(git rev-parse --short HEAD)"
git fetch --prune origin

if ! git rev-parse --verify --quiet origin/main >/dev/null; then
  echo "origin/main missing after fetch"
  exit 1
fi

remote="$(git rev-parse --short origin/main)"
if [[ "$before" == "$remote" ]]; then
  echo "already $before"
  exit 0
fi

if ! git merge-base --is-ancestor HEAD origin/main; then
  echo "local $before has commits not on origin/main; refusing (ff-only)"
  exit 1
fi

git pull --ff-only origin main
echo "updated $before -> $(git rev-parse --short HEAD)"
```

### `/etc/systemd/system/satslab-mine-pull.service`
```ini
[Unit]
Description=Fast-forward SatsLab Block Miner from GitHub
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=satslab-mine
Group=satslab-mine
WorkingDirectory=/var/www/satslab-mine
TimeoutStartSec=120
Nice=10
Environment=GIT_TERMINAL_PROMPT=0
ExecStart=/bin/bash -c 'echo "===== $(date -u +%%Y-%%m-%%dT%%H:%%M:%%SZ) start ====="; /usr/local/bin/satslab-mine-pull; status=$?; echo "===== $(date -u +%%Y-%%m-%%dT%%H:%%M:%%SZ) exit $status ====="; exit $status'
StandardOutput=append:/var/log/satslab-mine/update.log
StandardError=append:/var/log/satslab-mine/update.log
NoNewPrivileges=true
PrivateTmp=true
```

### `/etc/systemd/system/satslab-mine-pull.timer`
```ini
[Unit]
Description=Pull SatsLab Block Miner from GitHub every 6 hours

[Timer]
# 00:55 / 06:55 / 12:55 / 18:55 UTC — offset from tiny-tap (:15), race (:25), hub (:35), hodl (:45).
OnCalendar=*-*-* 00/6:55:00 UTC
Persistent=true
RandomizedDelaySec=120
Unit=satslab-mine-pull.service

[Install]
WantedBy=timers.target
```

Enable and verify:
```bash
systemctl daemon-reload
systemctl enable --now satslab-mine-pull.timer
systemctl start satslab-mine-pull.service
cat /var/log/satslab-mine/update.log
```

## 4. Logrotate configs (both `satslab-hodl` and `satslab-mine`)
Mirror `/etc/logrotate.d/satslab-race` for both new games (mode `0644`):

### `/etc/logrotate.d/satslab-hodl`
```
/var/log/satslab-hodl/update.log {
    weekly
    rotate 8
    compress
    missingok
    notifempty
    copytruncate
}
```

### `/etc/logrotate.d/satslab-mine`
```
/var/log/satslab-mine/update.log {
    weekly
    rotate 8
    compress
    missingok
    notifempty
    copytruncate
}
```

Verify syntax with:
```bash
logrotate -d /etc/logrotate.d/satslab-hodl /etc/logrotate.d/satslab-mine
```

## 5. Caddy block (`/etc/caddy/Caddyfile`)
Add the following block (mirrors `hodl.satslab.cc` / `race.satslab.cc` with `import hide_git`, strict CSP, and 404s for internal repo files):
```caddyfile
mine.satslab.cc {
	import hide_git
	@internal path /tests /tests/* /scripts /scripts/* /design.md /deploy-plan.md /README.md
	respond @internal 404
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "no-referrer"
		X-Frame-Options "DENY"
		Permissions-Policy "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()"
		Cross-Origin-Opener-Policy "same-origin"
		Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
		-Server
	}
	encode gzip
	root * /var/www/satslab-mine
	file_server
}
```

Validate and reload Caddy:
```bash
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
```

## 6. Homepage card & refreshed OG image (`stephanlivera/satslab-hub`)
Prepared on branch `add-mine-card` (branched from `d0deebe`, NOT pushed to `main`):
- Adds `assets/project-mine-720.webp` and `assets/project-mine-1080.webp`
- Adds the `Block Miner` card linking to `https://mine.satslab.cc/`
- Updates the header ticker from `4 live` to `5 live` and `powerlaw · kids · race · hodl · mine`
- Updates page metadata and `README.md`
- Regenerates `assets/og-image.jpg` (1200×630) to showcase all 5 live projects

To publish on approval:
1. Fast-forward/merge `add-mine-card` into `main` on `stephanlivera/satslab-hub` and push `main`.
2. Trigger `systemctl start satslab-hub-pull.service` on the VPS.

## 7. Post-deploy verification
```bash
curl -sSI https://mine.satslab.cc/ | head -n 20
curl -sSI https://mine.satslab.cc/.git/HEAD          # expect 404
curl -sSI https://mine.satslab.cc/tests/             # expect 404
curl -sSI https://mine.satslab.cc/scripts/           # expect 404
curl -sSI https://mine.satslab.cc/design.md          # expect 404
curl -sSI https://mine.satslab.cc/assets/og-image.png # expect 200
curl -sS  https://satslab.cc/ | grep -E "5 live|mine.satslab.cc"
```
Also spot-check `https://mine.satslab.cc/` and `https://satslab.cc/` in headless Chrome (desktop 1440×900 & phone 390×844) for zero console/CSP errors, and verify sibling sites (`powerlaw` + `/api/health`, `kids`, `race`, `hodl`, `etf` 302, and private Listen Later feed) still work. Update `/root/README.md` and `/root/AGENTS.md`.

## 8. Rollback
1. Restore the Caddyfile backup and reload Caddy:
   ```bash
   cp -a /etc/caddy/Caddyfile.bak-<timestamp> /etc/caddy/Caddyfile
   caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
   ```
2. Revert the `add-mine-card` commit on `stephanlivera/satslab-hub` `main` and run `systemctl start satslab-hub-pull.service`.
3. Stop/disable the timer and remove files/user:
   ```bash
   systemctl disable --now satslab-mine-pull.timer
   rm -f /etc/systemd/system/satslab-mine-pull.{service,timer} /usr/local/bin/satslab-mine-pull /etc/logrotate.d/satslab-mine
   systemctl daemon-reload
   rm -rf /var/www/satslab-mine /var/log/satslab-mine
   userdel satslab-mine
   ```
