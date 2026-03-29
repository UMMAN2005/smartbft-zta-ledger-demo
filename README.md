# SmartBFT ZTA Ledger Demo

Interactive demonstration of **Byzantine fault-tolerant consensus** (SmartBFT-style phases) for **zero-trust UAV evaluation**, with optional **on-chain revocation** via **Kaleido FireFly** and **Hyperledger Fabric**.

## Features

- **Web UI** (FastAPI-served HTML/CSS/JS): configure network size `N`, Byzantine nodes `f`, drone fleet, and unsafe scenarios.
- **Protocol phases**: Pre-Prepare, View Change (when applicable), Prepare, Commit — with animated “packet” flows on the topology.
- **Replay**: step through phases slowly after a run; **phase log** opens in a scrollable modal (all drones).
- **Ledger**: fetch recent messages from FireFly; click a row for full JSON + payload data.
- **Simulation engine** (`smartbft_engine.py`): quorum from designed `f = ⌊(N−1)/3⌋`, view-change only when honest nodes can meet quorum, deterministic commit ACK/NACK for Byzantine nodes.

## Requirements

- Python **3.12+** (see `runtime.txt` for Render)
- A Kaleido FireFly namespace with broadcast + messages API access (for live ledger features)

## Local setup

```bash
cd LEDGER
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

Copy environment template and fill in your values (never commit `.env`):

```bash
cp .env.example .env
```

| Variable | Purpose |
|----------|---------|
| `FIREFLY_BASE` | FireFly API base for your namespace (no trailing path beyond what your Kaleido URL uses) |
| `KALEIDO_AUTH` | `Basic …` header value for FireFly |

Run the app:

```bash
uvicorn app:app --host 0.0.0.0 --port 8000 --reload
```

Open **http://localhost:8000**.

## Project layout

| Path | Role |
|------|------|
| `app.py` | FastAPI routes, simulation + ledger APIs, static mount |
| `smartbft_engine.py` | Consensus simulation |
| `kaleido_ledger.py` | Async FireFly client (broadcast + fetch) |
| `config.py` | Settings from environment |
| `static/` | `index.html`, `style.css`, `app.js` |

## Deploy (public URL, no domain)

This app is a **single Python web process**. **Render** and **Railway** are a better fit than Netlify/Vercel for the API + UI together.

### Render

1. Push this repo to GitHub (without `.env`).
2. New **Web Service** → connect repo.
3. **Build:** `pip install -r requirements.txt`  
   **Start:** `uvicorn app:app --host 0.0.0.0 --port $PORT`
4. Add secrets: `KALEIDO_AUTH`, `FIREFLY_BASE`.

Optional: use the included `render.yaml` as a **Blueprint**.

### Railway

1. New project → **Deploy from GitHub**.
2. Set variables `KALEIDO_AUTH`, `FIREFLY_BASE`.
3. Start command (if not auto-detected): `uvicorn app:app --host 0.0.0.0 --port $PORT`  
   See `railway.toml`.

## Security

- Do **not** commit real credentials. `.gitignore` excludes `.env`.
- Rotate Kaleido credentials if they were ever committed or shared.

## License

MIT — see [LICENSE](LICENSE).
