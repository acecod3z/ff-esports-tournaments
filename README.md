# Free Fire Esports Tournament Platform (UPI)

A fast, zero-dependency Node.js web application for hosting Free Fire tournaments with UPI QR payments, UTR verification, and custom Room ID & Password distribution.

## Pages
- **Player Site (`/`)**: Browse matches, register Solo/Duo/Squad teams, scan dynamic UPI QR code & submit 12-digit UTR, and check Registration Status + Room ID/Password.
- **Admin Panel (`/admin`)**: Direct URL only (not linked from the player navbar). Manage tournaments, verify/reject UPI UTR payments, release custom Room ID & Passwords, track winner UPI payouts, and configure your receiving UPI ID.

---

## Run Locally
```bash
npm start
```
Open:
- Player Page: `http://localhost:3000/`
- Admin Page: `http://localhost:3000/admin`

---

## Upload to GitHub
```bash
git init
git add .
git commit -m "Initial Free Fire tournament site"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

---

## Deploy Live (Free / Easy Options)

### Option 1: Render (Recommended)
1. Push this repo to GitHub.
2. Go to [render.com](https://render.com) → **New Web Service** → connect your GitHub repo.
3. Settings:
   - **Build Command**: *(leave blank — zero dependencies)*
   - **Start Command**: `npm start`
4. Add **Environment Variables**:
   - `ADMIN_PASSWORD` = *(set a strong password for `/admin`)*
   - `ADMIN_UPI_ID` = *(your real UPI ID, e.g. `yourname@okaxis`)*
   - `SITE_NAME` = *(optional, e.g. `BOOYAH ARENA`)*
5. *(Optional for persistent storage across restarts)*: Attach a Render Disk (e.g. mounted at `/var/data`) and set `DATA_DIR=/var/data` and `UPLOADS_DIR=/var/data/uploads`.

### Option 2: Railway / VPS
- Connect your GitHub repo, set `ADMIN_PASSWORD` and `ADMIN_UPI_ID` in environment variables, and run `npm start`.
- Note: On first boot without an existing `data/db.json`, `ADMIN_PASSWORD` sets your admin password (default fallback is `admin123` if not set — change it immediately in `/admin` → Settings).
