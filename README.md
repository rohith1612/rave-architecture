# RAVE — Reputation Architecture Verified Evidence

[Open the Orbit demo store](http://127.0.0.1:5000/) · [Extension folder](extension/) · [Presentation screenshots](demo/)

**Analyse reviews before you buy. Verify a purchase only when you want to post.** RAVE is a Chromium extension with a local demo store called Orbit. Each of the 24 sample reviews has a simulated **Verified purchase** or **Purchase unverified** label for that item. A verified buyer can still post suspicious content.

The **Phase 1 NLP is a demonstration**: language rules, duplicate text and timing checks produce repeatable scores. The extension generates and verifies a real Groth16 proof. The local Hardhat contract verifies the proof before issuing a badge.

![RAVE toolbar popup analysing the NovaFit Smart Band on Orbit](demo/01a-rave-toolbar.png)

## Setup

Use Linux, macOS or WSL with Bash, `curl`, Node.js 22+ with npm, Python 3.12–3.14 with `venv`, and Google Chrome or Chromium. Install the dependencies once with an internet connection:

```sh
git clone https://github.com/rohith1612/rave-architecture.git
cd rave-architecture
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
```

## Run the demo

From the repository root, run:

```sh
npm start
```

Keep the terminal open. The script starts or reuses Hardhat at `127.0.0.1:8545` (chain `31337`), deploys the badge contract if necessary, and starts the Flask store and API at `127.0.0.1:5000`. The compiler, proving files, UI assets and rules run locally after setup. No model download, payment, cloud account or wallet extension is required.

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the repository’s **`extension/`** folder (the one containing `manifest.json`). Pin RAVE from the browser’s Extensions menu.
3. Open **http://127.0.0.1:5000/**. Click the RAVE shield in the browser toolbar. **Reviews**, **Verify** and **Dashboard** are inside the popup.

After updating the code or redeploying the contract, click **Reload** on RAVE’s card at `chrome://extensions` and refresh the store tab.

## Two-minute walkthrough

1. Click **Analyse reviews**. Select a reason for its evidence. **View highlighted reviews** scrolls to the first flag. **Clear scan** removes markings and the toolbar score, keeping the dashboard history.
2. Switch categories, reopen RAVE and scan each listing. The original dataset gives:

| Store tab | Product | Trust score | Suspicious |
|---|---|---|---|
| Audio | AeroPulse Wireless Earbuds | **52 · Caution** | 4 of 10 |
| Wearables | NovaFit Smart Band | **42 · Suspicious** | 5 of 9 |
| Home & Kitchen | BrewMaster Electric Kettle | **97 · Trusted** | 0 of 5 |

3. **Dashboard** compares up to three recent listings. Click **Open full dashboard** for the graph, review table, evidence and your purchase status for the selected item.
4. On the kettle listing, choose **Write a review** → **Verify purchase privately**. The sample order is ready to use. Alternatively, use Orbit’s **Add to cart** → bag icon → **Place demo order**, then reopen RAVE with the receipt visible. Only items on that receipt get verified.
5. In the composer, try `BUY NOW!!! AMAZING PRODUCT!!! BEST EVER!!!` and choose **Post demo review**. RAVE immediately checks the new review. Look for both a green **Verified purchase** badge and a **Suspicious** explanation on the same review. The product’s overall score is separate.
6. Click **Verify → View proof details** for the proof and badge transaction. **Verify another order** resets verification for this item. Demo posts are page-local, one per product until reload. Refresh Orbit to restore the sample set.

<img src="demo/01-reviews.png" alt="RAVE review analysis before purchase" width="300"> <img src="demo/11-post-scan.png" alt="A verified but suspicious review" width="300">

**What the proof establishes:** knowledge of the private inputs behind a demo order commitment. The popup checks the entered order against the current demo issue or sample fixtures. Orbit simulates which products were ordered; that association is local metadata. The circuit does not establish that a real merchant took payment or that the review is truthful.

## Architecture

Public review analysis and private purchase verification follow separate paths:

```text
Orbit public DOM → content script ↔ popup → POST /extract → Flask controller
                                    ↑                        ├─ NLP + NetworkX
                                    │                        ├─ weighted score
                                    │                        └─ context → LangChain ↔ FAISS
                                    │                                              ↓
                                 GET /results?id=… ← SQLite ← cited template / optional Ollama
                                    └→ extension session → popup dashboard + full extension tab

Private order ID + nonce → Circom / snarkjs WASM → local Groth16 verification
  → proof and public signals → wallet → Hardhat :8545 → RAVESBT.verifyAndMint
  → Groth16Verifier → VerifiedPurchaseMinted → POST /verify → SQLite + dashboard
```

- **Presentation / client.** `dashboard/store.html` is generated from `data/sample_reviews.json`. Clicking RAVE injects `extension/content.js` into the active tab. `extension/popup.html`, `popup.css`, `popup.js` drive verification, analysis, evidence, the review composer and compact dashboard. `extension/dashboard.html` is the full HTML/Tailwind/JS dashboard. Flask serves only the storefront and APIs.
- **Application / data.** The extension runs its own `extension/engine/` NLP, graph and TF-IDF pipeline. Only the demo store also sends public reviews with pseudonymised reviewer IDs to localhost. `backend/app.py` runs the API path, and `backend/db.py` stores `analyses`, `reviews`, `verified_badges` and `zk_audit` in SQLite. `extension/scans.js` uses extension-only `chrome.storage.session` for recent scans. The dashboard starts empty and shows actual scans from this session, including when the API is offline. Compatible third-party HTML review pages use the local engine only.
- **Intelligence.** Listing risk = `0.55 × mean linguistic risk + 0.45 × mean graph risk + cluster penalty`. A matching group of at least three reviewers adds `0.15`. For individual reviews, strong language evidence (risk ≥ `0.60`) sets a minimum risk even without a group. Purchase status never discounts review risk. Rounded trust scores are `100 × (1 − capped risk)`. Below 50 is suspicious, 50–74 is caution, 75+ is trusted. The rules are a demonstration, not a validated fraud detector.
- **Knowledge.** Product context and review flags feed a LangChain retrieval pipeline over local TF-IDF vectors in FAISS. `models/rag_kb.json` supplies the citations. The default explanation is deterministic. `OLLAMA_MODEL` enables an already-installed local model; no model is pulled during a demo. `RAVE_NLP=tinybert` opts into local Hugging Face sentiment inference via ONNX, off by default.
- **ZK.** `extension/zk/zk-gate.js` and `zk-circuit/commitment.circom` use `Poseidon(orderField, nonce)` and `Poseidon(orderField, appSecret)` as public commitment and nullifier. Raw order input and nonce stay in memory. The extension stores the proof, public signals and receipt, and rechecks the proof on restore and before posting a review. Review analysis runs on public reviews with no proof. A missing testnet is labelled **Verified on this device only**. Proof failures and contract rejections keep posting locked.
- **Blockchain.** `contracts/RAVESBT.sol` calls the generated verifier externally, so its assembly return cannot exit the mint function. It uses the proof-bound nullifier, rejects repeats, allows one non-transferable badge per wallet, and emits `VerifiedPurchaseMinted`. Flask checks this event on the deployed contract before recording a badge. `scripts/deploy.js` writes the contract address and ABI to `extension/vendor/contract.json`.

### Local routes

| Method | Route | Purpose |
|---|---|---|
| POST | `/extract` | Analyse `{product, reviews}` and return an `analysisId` |
| GET | `/results?id=…` | Return that stored analysis |
| POST | `/analyze`, `/api/analyze` | Analyse and return the result directly |
| POST | `/verify` | Verify a mint receipt by `{txHash}` |
| GET | `/api/verification/status`, `/api/audit` | Local chain overview and public proof audit |
| GET | `/api/health`, `/api/products`, `/api/products/<id>`, `/api/kb` | Service, samples and knowledge base |

## Rebuild and check

Run these from a second terminal with the stack running. The browser checks require a recent Chromium build with the CDP `Extensions.loadUnpacked` command. If necessary, set `CHROME` to the Chromium executable path. The headed Linux checks below use Xvfb.

```sh
npm run zk:test                 # local proof and tamper rejection
npm run check:extension         # real popup, scores, badges, posting and offline analysis
xvfb-run -a node scripts/extension-check.js --headed --reopen  # 15 visible open/close cycles
xvfb-run -a -s '-screen 0 1440x960x24' node scripts/browser-check.js --headed --capture
```

The last command refreshes `demo/` and runs the dashboard proof lab. Browser checks mint test badges. For the standalone contract checks use `npm run deploy` followed by `npm run e2e` on a fresh deployment.

`npm run build:ui` regenerates the store, icon sprites, extension KB and Tailwind utilities. The included proof files are ready to use. To rebuild the circuit, install Circom 2 at `bin/circom`, run `npm run zk:setup` (local Powers of Tau), then `npm run deploy`.

### Troubleshooting

- **Store unavailable:** check `curl http://127.0.0.1:5000/api/health` and `.logs/hardhat.log`. Ports `5000` and `8545` must be available for the demo.
- **Popup is stale:** reload the unpacked extension and refresh Orbit. Use the toolbar icon on the product page, not the dashboard tab.
- **All demo wallets used:** `npm run deploy` creates a fresh contract. Reload RAVE and select **Verify another order** for the item.
- **Stop:** Ctrl+C in the server terminal stops Flask. The local Hardhat node is reused on the next launch.

## Local demo assets

Product photos: Beats Studio Buds + (Apple Store), Charge 6 (Google Store), Electric Kettle 2 (Xiaomi). Sample avatars: Random User. The fictional product names, prices, orders and reviews are demonstration data. DM Sans and Lucide licences are in the bundled `assets/` folders. Optional sentiment model: [AdamCodd/tinybert-sentiment-amazon](https://huggingface.co/AdamCodd/tinybert-sentiment-amazon/tree/04f283ed198b6f36645db7bfad62ac2fa2e54769/onnx).
