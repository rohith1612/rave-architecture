#!/usr/bin/env bash
# Start the full RAVE MVP stack (local Hardhat node + contract + Flask UI/API).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [[ ! -x node_modules/.bin/hardhat || ! -x .venv/bin/python ]]; then
  echo "Install the Node and Python dependencies first (see README.md)." >&2
  exit 1
fi
mkdir -p .logs

if ! curl -s -X POST -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' \
  http://127.0.0.1:8545 | grep -q '0x7a69'; then
  echo "[1/3] Starting Hardhat node on 127.0.0.1:8545 (chain 31337)…"
  nohup node_modules/.bin/hardhat node --hostname 127.0.0.1 > .logs/hardhat.log 2>&1 &
  for attempt in {1..30}; do
    curl -s -X POST -H 'Content-Type: application/json' \
      --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' \
      http://127.0.0.1:8545 | grep -q '0x7a69' && break
    if [[ $attempt == 30 ]]; then
      echo "Hardhat did not start. Check .logs/hardhat.log." >&2
      exit 1
    fi
    sleep 1
  done
else
  echo "[1/3] Hardhat node already running."
fi

if node -e '
  const {ethers} = require("ethers");
  const info = require("./extension/vendor/contract.json");
  const rpc = new ethers.JsonRpcProvider("http://127.0.0.1:8545", 31337);
  new ethers.Contract(info.address, info.abi, rpc).badgeCounter()
    .then(() => process.exit(0)).catch(() => process.exit(1));
' 2>/dev/null; then
  echo "[2/3] RAVESBT already deployed."
else
  echo "[2/3] Compiling & deploying RAVESBT…"
  npx hardhat compile >/dev/null
  npx hardhat run scripts/deploy.js --network localhost
fi

echo "[3/3] Orbit: http://127.0.0.1:5000/ · Harbor: http://127.0.0.1:5001/"
echo "Open RAVE from the browser toolbar to verify on one store and review on the other."
if curl -fsS --max-time 2 http://127.0.0.1:5000/api/health 2>/dev/null | grep -q 'RAVE'; then
  if ! curl -fsS --max-time 2 http://127.0.0.1:5001/ 2>/dev/null | grep 'Harbor' >/dev/null; then
    echo "Restart the Flask process on port 5000 to launch both stores." >&2
    exit 1
  fi
  echo "RAVE is already running."
  exit 0
fi
exec .venv/bin/python backend/app.py
