# HZ Excise and Taxation Consultancy — Live Web App

Standalone, deployable web app with a real database and server. Public
website + customer tracker + PIN-protected backend, one shared SQLite
database. **No address, no owner name, no "Government Approved" anywhere.**

## What is inside

- `server.js` — Node.js + Express server, SQLite (`better-sqlite3`)
- `public/index.html` — the whole website (navy blue + gold), tracker and
  backend panel in one page
- `public/assets/hz-logo.webp` — the HZ logo, served locally (no external link)
- `hz-excise.db` — created automatically on first start; **ships empty (0 cases)**
- `uploads/` — biometric pictures uploaded by customers (created automatically)

## Features

- **Public website:** hero (24/7 Services), 6 Motor Branch services, Track
  Application, working Bike Fee Calculator, Documents Checklist, Token Tax
  Due Checker, 4-step process, 8 FAQs, WhatsApp booking form, Online
  Services banner. Contacts: Muhammad Faizan Zahoor 0324-1521102,
  Zubair Gujjar 0326-4416796.
- **Fee Calculator (bike only):** 70cc local/China Rs 4,815 · Honda genuine
  70cc Rs 5,315 · 100–125cc Rs 5,815 · plus flat Rs 1,500 service charges
  (totals Rs 6,315 / 6,815 / 7,315). Ride and pick-and-drop charges are
  NOT included. 150cc+ and cars show "Call for Fees".
- **Tracker (public):** search by Application ID or Registration Number —
  date issued, 29-day deadline, days left, seller/purchaser biometric
  status, 6-step timeline. Customers can upload biometric pictures.
  Public responses **never** include the customer's mobile number.
- **Backend (hidden):** no button, tab, link, icon or hint anywhere in the
  public UI — the public tracker says "hamari team" instead. Backend opens
  **only** via the `#/admin` hash route (add `#/admin` at the end of the
  site URL). PIN-protected: set the PIN on first use; the server verifies
  the PIN (salted scrypt hash, never stored in plain text) on **every**
  backend action. Backend can add cases, search/filter (Pending /
  Verification Pending / Due Soon / Overdue / Complete), view uploaded
  pictures, Verify → Done, then Inspection → Approval → Transfer Complete
  with strict stage-order gating. Delete only via explicit PIN-gated
  backend delete with confirmation.
- **Persistence:** cases stay in the database permanently. Nothing
  auto-deletes or expires.
- **No auto WhatsApp reminders** — they need WhatsApp Business API
  (Meta/Twilio/360dialog) and are deliberately not built here. Use the
  backend Due Soon / Overdue filter + manual WhatsApp messages for now.

## Run locally

```bash
cd hz-excise-live
npm install
npm start
# open http://localhost:3000
```

First use: open `http://localhost:3000/#/admin` and set your PIN
(minimum 4 digits). Keep it secret — anyone with the PIN can change cases.

Environment variables (optional):

| Variable     | Default            | Meaning                         |
| ------------ | ------------------ | ------------------------------- |
| `PORT`       | `3000`             | Port the server listens on      |
| `DB_PATH`    | `./hz-excise.db`   | SQLite database file            |
| `UPLOAD_DIR` | `./uploads`        | Folder for biometric pictures   |

## Deploy on Render (free tier) — exact steps

1. Push this folder to a GitHub repository (e.g. `hz-excise-live`).
   Do **not** commit `node_modules/`, `*.db` or `uploads/` (they are in
   `.gitignore`). The database is created fresh on Render, empty.
2. Go to [dashboard.render.com](https://dashboard.render.com) → **New +**
   → **Web Service** → connect the GitHub repo.
3. Settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
   - **Environment Variables:** none required (Render sets `PORT`
     automatically; the app reads it).
4. Click **Create Web Service**. Render gives you a URL like
   `https://hz-excise-live.onrender.com` — that is your live link.
   Share that link with customers.
5. **Backend access on the live link:** open
   `https://hz-excise-live.onrender.com/#/admin` and set your PIN on
   first use. The `#/admin` route is not linked anywhere on the public
   site, so customers never see it.
6. **Important — free-tier disk:** Render's free tier has an **ephemeral
   filesystem**. If the service restarts, the SQLite file and uploaded
   pictures can be lost. For production use, add a Render **Persistent
   Disk** (paid) mounted at the app folder, or move the database to a
   hosted Postgres (e.g. Render's free Postgres) — the app currently
   uses SQLite, so a persistent disk is the simplest safe option.
   Until then, keep a regular backup: download `hz-excise.db` from the
   service shell, or export your cases from the backend list.

## Troubleshooting — native build on restricted VMs

On a normal host (including Render) `npm install` downloads a prebuilt
`better-sqlite3` binary and just works. On a restricted VM where the
prebuilt binary cannot be downloaded **and** `node-gyp` cannot extract
the Node headers (error `TAR_ENTRY_ERROR EPERM: operation not permitted,
fchown`), build it manually against downloaded headers:

```bash
npm install --ignore-scripts
curl -sL https://nodejs.org/dist/v24.22.1/node-v24.22.1-headers.tar.gz -o /tmp/node-headers.tar.gz
mkdir -p /tmp/node-headers && tar --no-same-owner -xzf /tmp/node-headers.tar.gz -C /tmp/node-headers
cd node_modules/better-sqlite3
node /opt/hatch-image/bin/npm-package/node_modules/node-gyp/bin/node-gyp.js rebuild \
  --nodedir=/tmp/node-headers/node-v24.22.1 --release
```

(Use the headers tarball matching your `node --version`.)

## Later changes

- **Changes made in this code** (here in Muse or in your repo) appear on
  the live link only after you **push to GitHub** — Render then redeploys
  automatically (same URL, no new link).
- **Cases you add in the backend** (customers, statuses, pictures) show
  on the live website **immediately** — no redeploy needed, because the
  website and backend share the same database.
- Never delete `hz-excise.db` unless you want to wipe all cases.
