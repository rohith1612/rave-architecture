#!/usr/bin/env bash
# Reset to a clean demo state: fresh Hardhat chain, fresh contract, empty audit DB.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

pkill -f "hardhat node" 2>/dev/null || true
pkill -f "backend/app.py" 2>/dev/null || true
sleep 1
rm -f data/rave.db
echo "Reset complete. Run: bash scripts/start-all.sh"
