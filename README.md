# VaniKhata

VaniKhata is a voice-first kirana-store ledger prototype. It combines a React dashboard, a FastAPI service, a persistent SQLite ledger, isolated shop accounts, an approval workflow, and a Gemini Live API audio bridge. The application starts in clearly labelled **Demo mode** when no Gemini key is configured; the demo uses a text/Hindi-Hinglish command simulator and never pretends that the response came from Gemini.

## What works

- Shop-owner registration and login, signed bearer tokens, password hashing, and shop-scoped customer/product/transaction/approval queries.
- Customer and inventory management, searchable tables, ledger history, activity logs, and live dashboard WebSocket notifications.
- Voice capture in supported browsers, Hinglish correction handling in demo commands, spoken browser read-back, explicit confirmation before ordinary sales, and owner-only approval for credit-limit overrides.
- Atomic stock and balance updates, rollback on failure, stock rechecks, idempotency keys, SQLite WAL, and a seeded sample ledger.
- Optional server-to-server Gemini Live audio sessions with function calls. The Gemini API key stays in the backend environment.

The demo owner is `owner@demo.local` with password `Demo123!`. Seed data includes Ramesh Kirana (₹42,000 due, ₹50,000 limit) and Fortune Oil (45 tins at ₹1,800). The provided corrected order of 12 tins totals ₹21,600; it waits for owner approval, then updates the balance to ₹63,600 and stock to 33.

## Run locally (Windows PowerShell)

From the project directory, open two PowerShell windows.

**Backend**

```powershell
Set-Location .\backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
Copy-Item .env.example .env
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

If PowerShell blocks venv activation, run `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` in that window, then activate it again. The backend creates its SQLite database and demo shop on its first start.

**Frontend**

```powershell
Set-Location .\frontend
npm install
npm run dev
```

Open the Vite URL printed in the frontend terminal (normally `http://localhost:5173`). Vite proxies `/api` requests and WebSockets to `http://localhost:8000`.

## Run locally (Linux/macOS)

Open two terminals from the project directory.

**Backend**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
cp .env.example .env
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

**Frontend**

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Python 3.10+ and Node.js 20+ are required.

## Try the hackathon demo

1. Sign in with `owner@demo.local` / `Demo123!`.
2. Open **Voice assistant** and choose **Load demo command**, or say/type: `Ramesh ke khate mein 10 tin oil daal do, nahi ruko, 12 tin.`
3. Vani uses the final quantity (12), checks Ramesh and Fortune Oil, and creates a pending approval. Stock and balance remain unchanged.
4. Open **Approvals** and choose **Approve override**. The app commits the ₹21,600 sale atomically. Ramesh's new balance is ₹63,600 and stock is 33 tins. Rejecting instead leaves both unchanged.
5. Ordinary under-limit transactions require the spoken/text read-back to be confirmed before saving.

The built-in demo parser is a bounded simulator, not a generative AI model. The microphone uses the browser's Web Speech recognition when available; typing the command always works.

## Gemini Live mode

Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/app/apikey). Add it only to `backend/.env`:

```dotenv
GEMINI_API_KEY=your-key
GEMINI_LIVE_MODEL=gemini-4-live
DEMO_MODE=true
```

Restart FastAPI. The `/api/agent/live` WebSocket connects from the backend to the official Gemini Live WebSocket API, streams 16 kHz PCM audio, enables input/output transcription, and exposes server-side `prepare_order` and `confirm_order` functions. Tool calls use the same validated order service as REST transactions; the model cannot write to the database directly. `gemini-4-live` is configurable with `GEMINI_LIVE_MODEL`. Without a valid key, the app remains in visibly labelled Demo mode. The key is never included in the frontend build or browser WebSocket URL.

## API and testing

- Health: `GET http://localhost:8000/api/health`
- Interactive API docs: `http://localhost:8000/docs`
- Backend tests: from `backend`, activate the virtual environment and run `pytest -q`.
- Test coverage includes final-quantity correction, stock checks, confirmation, approval/rejection, atomic updates, duplicate requests, rollback, shop isolation, owner authorization, and ten concurrent authenticated dashboard clients.

The seed runs only when the demo shop does not already exist. For a fresh demo database, stop the backend and remove `backend/vanikhata.db` (plus its `-wal` and `-shm` files, if present), then restart. Do not remove a database that contains real shop data.

## Deploy with Docker Compose

Copy `.env.example` to `.env`, set a unique random `JWT_SECRET`, and optionally add `GEMINI_API_KEY`. Then run:

```bash
docker compose up --build -d
docker compose logs -f vanikhata
```

Open `http://localhost:8000`. SQLite data is persisted in the `vanikhata-data` Docker volume. Back up the database by stopping the service and copying `/data/vanikhata.db` from the volume; include its WAL files only after a clean stop. For a publicly reachable deployment, terminate HTTPS at a trusted reverse proxy, set restrictive `CORS_ORIGINS`, use a secret manager for `JWT_SECRET` and `GEMINI_API_KEY`, and back up the volume. This configuration is intended for a small 5–10-user hackathon demo, not unlimited scale or high-write production workloads.

## Upload to GitHub

The repository is arranged into `frontend/` and `backend/`. `.gitignore` excludes environment files, virtual environments, Python caches, Node dependencies, build output, temporary files, and SQLite/database files so local secrets and business data are not uploaded. Keep `.env.example` files as templates; do not remove or commit your local `.env` or database. Before the first push, inspect `git status --ignored` and confirm no credentials or customer data are staged.

## Deploy frontend to Vercel and backend to Render

The root `render.yaml` configures the FastAPI service, `/api/health` check, environment settings, and a persistent disk for SQLite. The disk requires a Render plan that supports persistent disks. In Render, create the service from this Blueprint and set `CORS_ORIGINS` to the exact public Vercel origin (for example `https://your-project.vercel.app`). Set `GEMINI_API_KEY` only if you want real Gemini Live mode; leaving it unset keeps the labeled demo mode available. Render generates `JWT_SECRET` automatically. Do not use the local database file for the deployed service.

In Vercel, import the same GitHub repository and set the project **Root Directory** to `frontend`. `frontend/vercel.json` contains the Vite build settings. Add the environment variable `VITE_API_URL` for Production and Preview to the Render service's public origin, without a trailing slash or `/api` (for example `https://vanikhata-api.onrender.com`), then redeploy. The frontend uses this origin for both REST calls and secure WebSocket connections. For local Vite development, leave `VITE_API_URL` empty so the proxy targets `localhost:8000`.

After both services deploy, check `https://your-render-service.onrender.com/api/health`, then sign in through the Vercel URL. Ensure the Vercel origin is included in Render's `CORS_ORIGINS`; otherwise browsers will block API requests. Each Render instance should use its persistent disk for SQLite data. Back it up independently; never upload the local SQLite database to GitHub.

## Configuration and security notes

`backend/.env.example` documents the backend settings. `DATABASE_URL` can point to another SQLAlchemy database URL, but the included deployment and concurrency target use SQLite WAL. Registration creates an owner and a new isolated shop; shop records are filtered server-side using the authenticated user's shop id. Approval endpoints are owner-only. Keep `.env`, database files, and backups private.
