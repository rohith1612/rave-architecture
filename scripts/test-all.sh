#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== 1. ZK circuit proof + verify (off-chain) ==="
node zk-circuit/selftest.js

echo "=== 2. AI pipeline (all sample products) ==="
.venv/bin/python -c "
import sys; sys.path.insert(0, 'backend')
from app import run_pipeline, sample_products
for p in sample_products():
    r = run_pipeline(p, p['reviews'])
    s = r['summary']
    print(f\"  {p['id']} {p['title']}: {s['trustScore']}/100 {s['verdict']} | clusters={len(r['graph']['clusters'])} | evidence={[e['id'] for e in r['explanation']['evidence']]}\")
"

echo "=== 3. On-chain E2E (requires fresh Hardhat node + deployed contract) ==="
node scripts/e2e-test.js
