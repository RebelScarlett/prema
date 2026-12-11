# Prema: prod at prema.red, test at dev.prema.red

Two servers, one codebase:

| | PROD | TEST |
|---|---|---|
| Where | DigitalOcean droplet (104.131.25.51) | LXC container on the home Proxmox box |
| URL | https://prema.red (www redirects) | https://dev.prema.red (login required) |
| How traffic gets in | Cloudflare proxy → nginx (HTTPS, certbot cert) | Cloudflare Tunnel → nginx on port 80 |
| Who can see it | Anyone (not announced yet) | Only you (and your partner), via Cloudflare Access |

Do the parts in order. Part 1 is done while DNS still points straight at the
droplet, because certbot needs that to issue the new certificate.

Files referenced below live in `deploy/nginx/` in this repo.

---

## Part 1: Droplet becomes prema.red (before touching DNS)

SSH in: `ssh root@104.131.25.51`

1. **Pull the new code** (this branch, once merged):
   ```bash
   cd ~/prema            # or wherever the repo is: check with `pm2 info 0`
   git pull
   ```

2. **Make sure `www.prema.red` resolves to the droplet.** At your registrar's DNS
   page, add an `A` record `www → 104.131.25.51` if it isn't there. Check with
   `dig +short www.prema.red` (should print the droplet IP).

3. **Get a certificate for prema.red + www:**
   ```bash
   ls /etc/letsencrypt/live/          # see what certs already exist
   certbot certonly --nginx --cert-name prema.red -d prema.red -d www.prema.red
   ```

4. **Swap the nginx configs.** Look first, so nothing is lost:
   ```bash
   ls -l /etc/nginx/sites-enabled/
   grep -l "default_server" /etc/nginx/sites-enabled/*
   ```
   Then:
   - If there is no catch-all yet, copy `deploy/nginx/00-default.conf` to `/etc/nginx/sites-available/00-default`
     and `ln -s ../sites-available/00-default /etc/nginx/sites-enabled/`.
     Remove `default_server` from any other config that has it.
   - Copy `deploy/nginx/prema.red.conf` over `/etc/nginx/sites-available/prema.red`
     (it already points at `/var/www/prema/frontend` and the existing
     `prema.red` cert, which covers www). It replaces the coming-soon page,
     which stays in `/var/www/prema.red` if you want it back.
   - Unlink the dev.prema.red config from `sites-enabled` (dev now lives at home).
   - Leave theparty.red alone.
   ```bash
   nginx -t && systemctl reload nginx
   ```

5. **Update `backend/.env` on the droplet:**
   ```
   BASE_URL=https://prema.red
   FRONTEND_URL=https://prema.red
   CORS_ORIGINS=https://www.prema.red
   COOKIE_SECURE=true
   ```
   Then `pm2 restart all --update-env` (or the process name from `pm2 ls`).

6. **Check it:** open https://prema.red, sign in, open an org page and refresh
   it (tests the `/orgs/<slug>` route). Run `certbot renew --dry-run`.

7. **Stripe (still test mode):** in the Stripe dashboard → Developers → Webhooks,
   add an endpoint `https://prema.red/api/webhooks/stripe` for
   `checkout.session.completed`. Put its signing secret in the droplet's
   `STRIPE_WEBHOOK_SECRET`, then `pm2 restart all --update-env`.

The droplet's database still holds the old dev data. That's fine while prod
isn't public; wipe or reseed it before launch.

---

## Part 2: Move prema.red DNS to Cloudflare

1. Cloudflare dashboard → **Add a domain** → `prema.red` → Free plan.
2. Cloudflare scans existing records. **Compare its list against your
   registrar's DNS page line by line** before continuing. It often misses:
   - Resend email records (`send` MX/TXT, `resend._domainkey` TXT, any SPF/DMARC).
     Without these, verification and reset emails stop sending.
   - Any `TXT` verification records.
3. Records to have:
   - `A  prema.red → 104.131.25.51` (orange cloud / Proxied)
   - `A  www → 104.131.25.51` (Proxied)
   - **Delete** any `dev` record. The tunnel creates it in Part 4.
   - Email records: DNS only (grey cloud). MX and TXT can't be proxied anyway.
4. At your registrar, replace the nameservers with the two Cloudflare gives you.
   Wait for Cloudflare to say the domain is **Active** (minutes to a few hours).
5. Cloudflare settings for prema.red:
   - SSL/TLS → Overview → **Full (strict)**.
   - SSL/TLS → Edge Certificates → **Always Use HTTPS: off**. nginx already
     redirects to HTTPS and leaves the path certbot renews through open.
6. Check: https://prema.red loads, and on the droplet `certbot renew --dry-run`
   still passes.

Tip: Cloudflare caches `script.js` and `style.css`. After a deploy, if you see
old behaviour, use Caching → **Purge Everything**.

---

## Part 3: Build the test container on Proxmox

### 3a. Create the container

Proxmox UI → local storage → CT Templates → Templates → download
`debian-12-standard` (or 13 if offered). Then **Create CT**:
- Unprivileged: yes. Nesting: yes (Options → Features).
- 2 cores, 2 GB RAM, 16 GB disk is plenty.
- Network: DHCP on `vmbr0`.

**For Tailscale** (needs the TUN device), before first start, on the Proxmox
host shell add to `/etc/pve/lxc/<ID>.conf`:
```
lxc.cgroup2.devices.allow: c 10:200 rwm
lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file
```
Start the container and open its console.

### 3b. Install packages (inside the container, as root)

```bash
apt update && apt full-upgrade -y
apt install -y curl git nginx postgresql ca-certificates gnupg

# Node: match the droplet's major version (`node -v` there).
# If starting fresh, use 22. Node 20 stopped getting security fixes in April 2026,
# and the server only runs `db/run-migrate.js`, which works on newer Node.
# Generate new migrations with drizzle-kit on your laptop (Node 20), not here.
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
npm install -g pm2
```

### 3c. Database

```bash
sudo -u postgres psql -c "CREATE USER prema WITH PASSWORD 'pick-a-long-password';"
sudo -u postgres psql -c "CREATE DATABASE prema_test OWNER prema;"
```

### 3d. App

```bash
git clone https://github.com/RebelScarlett/prema.git /opt/prema
cd /opt/prema/backend
npm ci
cp .env.example .env
nano .env
```
`.env` values for test:
```
PORT=3000
DB_USER=prema
DB_HOST=localhost
DB_NAME=prema_test
DB_PASSWORD=<the password above>
DB_PORT=5432
SESSION_SECRET=<output of: openssl rand -hex 32>
COOKIE_SECURE=true
RESEND_API_KEY=<same as droplet>
BASE_URL=https://dev.prema.red
FRONTEND_URL=https://dev.prema.red
STRIPE_SECRET_KEY=<sk_test_...>
STRIPE_PUBLISHABLE_KEY=<pk_test_...>
STRIPE_WEBHOOK_SECRET=<filled in at Part 5>
```
Then (from the `backend` folder, so the migrations path resolves):
```bash
node db/run-migrate.js
node db/seed.js            # optional: sample data
pm2 start server.js --name prema-test
pm2 save
pm2 startup                # run the command it prints
```

### 3e. nginx

```bash
cp /opt/prema/deploy/nginx/dev.prema.red.conf /etc/nginx/sites-available/prema
ln -s ../sites-available/prema /etc/nginx/sites-enabled/prema
rm /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
curl -s localhost/api/health      # → {"status":"ok",...}
```

---

## Part 4: Cloudflare Tunnel + Access (dev.prema.red)

### 4a. Tunnel

Cloudflare dashboard → **Zero Trust** (pick the free plan if asked) →
Networks → **Tunnels** → Create a tunnel → **Cloudflared** → name it
`proxmox-prema-test`.
- Choose **Debian**, 64-bit. Copy the install commands it shows and run them in
  the container. The last one looks like `cloudflared service install eyJ...`.
- The tunnel should show **Healthy**.
- Next step, add a public hostname (newer UI: "Published application route"):
  subdomain `dev`, domain `prema.red`, service **HTTP** → `localhost:80`.
  This creates the `dev` DNS record for you.

### 4b. Access (the login wall)

Zero Trust → Access → **Applications** → Add → **Self-hosted**:
- Name `Prema test`, domain `dev.prema.red`.
- Policy: Action **Allow**, Include → **Emails** → your email (and your
  partner's).
- Login method: **One-time PIN** (emails you a code) is fine.

**Let Stripe through.** Stripe's webhook can't log in, so add a second
self-hosted application:
- Domain `dev.prema.red`, path `api/webhooks/stripe`.
- Policy: Action **Bypass**, Include → **Everyone**.
The route still checks Stripe's signature, so this is safe.

Check: a private browser window on https://dev.prema.red should show the
Cloudflare login, then the site.

---

## Part 5: Stripe for test

Stripe dashboard (test mode) → Webhooks → add endpoint
`https://dev.prema.red/api/webhooks/stripe`, event `checkout.session.completed`.
Copy its signing secret into the container's `.env` as `STRIPE_WEBHOOK_SECRET`,
then `pm2 restart prema-test --update-env`. Run a test contribution with card
`4242 4242 4242 4242`.

---

## Part 6: Tailscale (admin from anywhere, laptop → test Postgres)

1. **Proxmox host:** `curl -fsSL https://tailscale.com/install.sh | sh && tailscale up`.
   The Proxmox UI is then at `https://<host-tailscale-name>:8006` from anywhere.
   Don't port-forward 8006.
2. **Container:** same install, `tailscale up`. Note its Tailscale IP
   (`tailscale ip -4`, a `100.x.y.z`).
3. **Let Postgres listen on Tailscale only:**
   ```bash
   # /etc/postgresql/<ver>/main/postgresql.conf
   listen_addresses = 'localhost,100.x.y.z'
   # /etc/postgresql/<ver>/main/pg_hba.conf  (add)
   host  prema_test  prema  100.64.0.0/10  scram-sha-256
   ```
   `systemctl restart postgresql`. If it fails to start at boot because
   Tailscale isn't up yet, use `listen_addresses = '*'` instead. pg_hba still
   only lets Tailscale addresses in, and nothing forwards 5432 from the internet.
4. **Laptop:** install Tailscale, then in your local `backend/.env`:
   `DB_HOST=100.x.y.z`, `DB_NAME=prema_test`, `DB_USER=prema`, and the password.

---

## Deploying changes from now on

```bash
# test (container)            # prod (droplet)
cd /opt/prema && git pull     cd ~/prema && git pull
cd backend && npm ci          cd backend && npm ci
node db/run-migrate.js        node db/run-migrate.js
pm2 restart prema-test        pm2 restart all
```
Then purge Cloudflare's cache if CSS/JS changed.
