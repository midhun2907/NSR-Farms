# NSR Farms — Supabase + Offline PWA Farm Operations Ledger

## 1. Database Setup (Supabase)
1. Open your Supabase project (`https://gzapenijrdjufjrzmpug.supabase.co`) → **SQL Editor**.
2. Paste and run the contents of `supabase/schema.sql` to create all 6 tables (`wages`, `cocoa_sales`, `expenses`, `employees`, `contracts`, `app_settings`).
3. Copy `.env.example` to `.env` and add your `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.

## 2. Local Development
```bash
npm install
npm run dev
```

## 3. GitHub Pages Deployment
1. Push all files (including `.github/workflows/deploy.yml`) to the `main` branch of your GitHub repository.
2. Go to **Settings → Secrets and variables → Actions** and add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
3. Go to **Settings → Pages → Source** and select **GitHub Actions**.
