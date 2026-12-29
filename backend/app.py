"""RAVE AI Detection Engine — Flask REST API (MVP)."""
import hashlib
import json
import os
import re
import sqlite3
import urllib.request
from pathlib import Path
from threading import Thread

from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.serving import make_server

from aggregator import aggregate
from graph_analysis import analyze_graph
from nlp_classifier import ENGINE, classify, predict_sentiments, scrub
from rag_engine import build_reasons, explain, load_kb
import db

ROOT = Path(__file__).resolve().parent.parent
SAMPLE_PATH = ROOT / "data" / "sample_reviews.json"
CONTRACT_JSON = ROOT / "extension" / "vendor" / "contract.json"


def load_contract_info():
    try:
        return json.loads(CONTRACT_JSON.read_text(encoding="utf-8"))
    except Exception:
        return {}


CONTRACT_INFO = load_contract_info()

app = Flask(__name__)
CORS(app)
db.init_db()


def reviewer_hash(raw_id: str) -> str:
    """Privacy-preserving pseudonymisation of reviewer identifiers."""
    return "rev_" + hashlib.sha256(str(raw_id).encode("utf-8")).hexdigest()[:10]


def run_pipeline(product: dict, reviews: list) -> dict:
    enriched = []
    sentiments = predict_sentiments([scrub(r.get("text")) for r in reviews])
    for idx, raw in enumerate(reviews):
        r = dict(text=scrub(raw.get("text")), rating=int(raw.get("rating", 3)))
        r["reviewId"] = f"{product.get('id', 'P')}-R{idx + 1}"
        r["author"] = scrub(raw.get("author") or f"Anonymous {idx + 1}")
        # A storefront's public badge is metadata, not a review-risk signal.
        r["verifiedPurchase"] = raw.get("verifiedPurchase") if isinstance(raw.get("verifiedPurchase"), bool) else None
        if r["verifiedPurchase"] and raw.get("verifiedVia") in ("Orbit", "Harbor"):
            r["verifiedVia"] = raw["verifiedVia"]
        r["reviewerHash"] = reviewer_hash(raw.get("reviewerId") or r["author"])
        r["timestamp"] = raw.get("timestamp") or ""
        nlp = classify(r, sentiments[idx])
        r.update(nlp)
        enriched.append(r)

    graph_result = analyze_graph(str(product.get("id", "DEMO")), enriched)
    summary = aggregate(enriched, graph_result)
    explanation = explain(summary, enriched, graph_result, product)

    return {
        "product": {
            "id": product.get("id", "DEMO"),
            "title": scrub(product.get("title") or "Imported Product"),
            "category": product.get("category") or "Imported",
            "image": product.get("image") or "📦",
            "price": product.get("price") or "",
            "store": product.get("store") or "Orbit",
            "gtin": product.get("gtin") or "",
        },
        "summary": summary,
        "classifier": ENGINE,
        "reviews": enriched,
        "graph": graph_result,
        "explanation": explanation,
        "reasons": build_reasons(summary, enriched, graph_result),
        "privacy": {
            "rawReviewerIdsStored": False,
            "orderIdSentToBackend": False,
            "note": "Reviewer identifiers are SHA-256 pseudonymised; Order IDs never leave the browser.",
        },
    }


def sample_products():
    return json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))


STORE = ROOT / "dashboard"
harbor = Flask("harbor", static_folder=None)


@harbor.get("/")
def serve_harbor():
    return send_from_directory(STORE, "harbor.html")


@app.get("/")
@app.get("/index.html")
@app.get("/store.html")
@app.get("/demo_product.html")
def serve_store():
    return send_from_directory(STORE, "store.html")


@app.get("/store.js")
@app.get("/store.css")
@app.get("/assets/<path:filename>")
@harbor.get("/store.js")
@harbor.get("/store.css")
@harbor.get("/harbor.css")
@harbor.get("/assets/<path:filename>")
def store_asset(filename=None):
    if filename:
        return send_from_directory(STORE / "assets", filename)
    return send_from_directory(STORE, request.path.lstrip("/"))


@app.post("/rpc")
def rpc_proxy():
    """Same-origin JSON-RPC proxy to the local Hardhat node (avoids browser CORS)."""
    target = os.environ.get("HARDHAT_RPC", "http://127.0.0.1:8545")
    try:
        payload = json.dumps(request.get_json(silent=True) or {}).encode("utf-8")
        req = urllib.request.Request(
            target, data=payload, headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            body = resp.read()
        return app.response_class(body, status=resp.status, mimetype="application/json")
    except Exception as exc:
        return jsonify({"jsonrpc": "2.0", "id": None,
                        "error": {"code": -32000, "message": f"Hardhat node unreachable: {exc}"}}), 502


# Selectors from RAVESBT ABI (getBadgeStatus(address), badgeCounter())
GET_BADGE_SELECTOR = "0x1964243f"
BADGE_COUNTER_SELECTOR = "0xe5ed9884"
DEMO_WALLETS = [
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
    "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
    "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
    "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
    "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f",
    "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720",
]


def _hardhat_call(data: str):
    payload = json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": "eth_call",
        "params": [{"to": CONTRACT_INFO["address"], "data": data}, "latest"],
    }).encode("utf-8")
    req = urllib.request.Request(
        os.environ.get("HARDHAT_RPC", "http://127.0.0.1:8545"),
        data=payload, headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=3) as resp:
        return json.loads(resp.read().decode("utf-8")).get("result")


@app.get("/api/verification/status")
def verification_status():
    """Local testnet overview. A nonzero count does not unlock the extension."""
    global CONTRACT_INFO
    CONTRACT_INFO = load_contract_info()
    if not CONTRACT_INFO or not CONTRACT_INFO.get("address"):
        return jsonify({"verified": False, "label": "Contract not deployed (local testnet)",
                        "badges": [], "auditVerified": 0})
    try:
        counter_hex = _hardhat_call(BADGE_COUNTER_SELECTOR)
        counter = int(counter_hex, 16) if counter_hex else 0
        badges = []
        for wallet in DEMO_WALLETS:
            data = GET_BADGE_SELECTOR + wallet[2:].lower().rjust(64, "0")
            res = _hardhat_call(data)
            if not res or len(res) < 130:
                continue
            words = [int(res[2 + i * 64: 2 + (i + 1) * 64], 16) for i in range(4)]
            if words[0]:  # hasBadge
                badges.append({
                    "wallet": wallet, "tokenId": words[1],
                    "blockNumber": words[2], "nullifierHash": hex(words[3]),
                })
        with sqlite3.connect(db.DB_PATH) as conn:
            audit_verified = conn.execute(
                "SELECT COUNT(*) FROM zk_audit WHERE status='VERIFIED_ON_CHAIN'"
            ).fetchone()[0]
        return jsonify({
            "verified": counter > 0 and len(badges) > 0,
            "label": (f"Verified Purchase · {counter} soulbound badge(s) on local testnet"
                      if counter > 0 else "Not verified on local testnet yet"),
            "chainId": 31337,
            "contract": CONTRACT_INFO["address"],
            "badgesIssued": counter,
            "badges": badges,
            "auditVerified": audit_verified,
        })
    except Exception as exc:
        return jsonify({"verified": False, "label": "Local testnet unreachable",
                        "error": str(exc), "badges": [], "auditVerified": 0})


@app.get("/api/health")
def health():
    return jsonify({"status": "ok", "service": "RAVE AI Engine",
                    "stage": f"{ENGINE} + NetworkX + LangChain + FAISS",
                    "ollamaModel": os.environ.get("OLLAMA_MODEL", "disabled (template fallback)")})


@app.get("/api/kb")
def kb():
    return jsonify({"chunks": load_kb()})


@app.get("/api/products")
def products():
    """Pre-compute overview scores for all sample products."""
    out = []
    for p in sample_products():
        res = run_pipeline(p, p["reviews"])
        out.append({
            "id": p["id"], "title": p["title"], "category": p["category"],
            "image": p["image"], "price": p["price"],
            "reviewCount": res["summary"]["totalReviews"],
            "trustScore": res["summary"]["trustScore"],
            "verdict": res["summary"]["verdict"],
            "suspiciousCount": res["summary"]["suspiciousCount"],
            "clusters": len(res["graph"]["clusters"]),
        })
    return jsonify({"products": out})


@app.get("/api/products/<product_id>")
def product_detail(product_id):
    for p in sample_products():
        if p["id"] == product_id:
            result = run_pipeline(p, p["reviews"])
            db.save_analysis(result)
            return jsonify(result)
    return jsonify({"error": "Product not found"}), 404


@app.post("/extract")
@app.post("/analyze")
@app.post("/api/analyze")
def analyze():
    """Analyse reviews posted by the browser extension or a demo HTML page."""
    payload = request.get_json(silent=True) or {}
    reviews = payload.get("reviews")
    if not isinstance(reviews, list) or not 1 <= len(reviews) <= 300:
        return jsonify({"error": "Expected 1–300 public reviews"}), 400
    if any(not isinstance(r, dict) or not isinstance(r.get("text"), str)
           or not 1 <= len(r["text"].strip()) <= 6000 or str(r.get("rating", 3)) not in ("1", "2", "3", "4", "5")
           for r in reviews):
        return jsonify({"error": "Invalid review text or star rating"}), 400
    product = payload.get("product") or {"id": "EXT", "title": "Imported Product Page"}
    if not isinstance(product, dict):
        return jsonify({"error": "Invalid product"}), 400
    result = run_pipeline(product, reviews)
    result["analysisId"] = db.save_analysis(result)
    if request.path == "/extract":
        return jsonify({"analysisId": result["analysisId"]}), 201
    return jsonify(result)


@app.get("/results")
def results():
    result = db.get_analysis(request.args.get("id", type=int))
    return jsonify(result) if result else (jsonify(error="Analysis not found"), 404)


MINT_TOPIC = "0x9c3dca3e6b6a1d96d87e2d282c304a4c79f0480dcde89e6f93358cbf1c767654"


@app.post("/verify")
def verify_receipt():
    """Only a matching mint event on the deployed contract can create a badge row."""
    tx_hash = str((request.get_json(silent=True) or {}).get("txHash", ""))
    if not re.fullmatch("0x[0-9a-fA-F]{64}", tx_hash):
        return jsonify(error="Expected a transaction hash"), 400
    address = load_contract_info().get("address", "").lower()
    body = dict(jsonrpc="2.0", id=1, method="eth_getTransactionReceipt", params=[tx_hash])
    rpc = urllib.request.Request(os.getenv("HARDHAT_RPC", "http://127.0.0.1:8545"),
                                 json.dumps(body).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(rpc, timeout=3) as response:
            receipt = json.load(response).get("result") or {}
    except (OSError, ValueError):
        return jsonify(error="Local testnet unavailable"), 503
    if address and receipt.get("status") == "0x1":
        for log in receipt["logs"]:
            topics = log["topics"]
            if log["address"].lower() != address or len(topics) != 4 or topics[0] != MINT_TOPIC:
                continue
            badge = dict(txHash=tx_hash.lower(), contract=address, wallet="0x" + topics[1][-40:],
                         tokenId=int(topics[2], 16), nullifier=str(int(topics[3], 16)),
                         commitment=str(int(log["data"][2:66], 16)), blockNumber=int(receipt["blockNumber"], 16))
            db.save_badge(badge)
            return jsonify(verified=True, **badge)
    return jsonify(error="No matching purchase badge"), 422


@app.post("/api/zk/attest")
def zk_attest():
    """Record only public ZK signals (commitment, nullifier, tx) — never Order ID."""
    payload = request.get_json(silent=True) or {}
    if payload.get("status", "VERIFIED_ON_CHAIN") == "VERIFIED_ON_CHAIN":
        return verify_receipt()
    commitment = str(payload.get("commitment", ""))
    nullifier = str(payload.get("nullifier", ""))
    if not commitment or not nullifier:
        return jsonify({"error": "commitment and nullifier are required"}), 400
    entry = {
        "commitment": commitment,
        "nullifier": nullifier,
        "txHash": payload.get("txHash"),
        "blockNumber": payload.get("blockNumber"),
        "status": payload.get("status", "VERIFIED_ON_CHAIN"),
    }
    db.save_zk_audit(entry)
    return jsonify({"ok": True, "record": entry})


@app.get("/api/audit")
def audit():
    return jsonify({"records": db.list_zk_audit()})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    # A separate origin and a storefront-only app: Harbor serves no API routes.
    with make_server("127.0.0.1", 5001, harbor, threaded=True) as second_store:
        Thread(target=second_store.serve_forever, daemon=True).start()
        app.run(host="127.0.0.1", port=port, debug=False)
