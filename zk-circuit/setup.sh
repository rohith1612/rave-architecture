#!/usr/bin/env bash
# RAVE ZK trusted setup (fully local, no external ptau download needed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
CIRCOM="${ROOT}/bin/circom"
SNARKJS="npx --no-install snarkjs"
BUILD="zk-circuit/build"
VENDOR="extension/vendor/zk"

mkdir -p "$BUILD" "$VENDOR" contracts

echo "[1/6] Compiling commitment.circom"
"$CIRCOM" zk-circuit/commitment.circom --r1cs --wasm --sym -o "$BUILD/"

echo "[2/6] Local Powers of Tau (2^11 = 2048 constraints capacity)"
if [ ! -f "$BUILD/pot11_final.ptau" ]; then
  $SNARKJS powersoftau new bn128 11 "$BUILD/pot11_0000.ptau" -v -e="RAVE MVP entropy"
  $SNARKJS powersoftau contribute "$BUILD/pot11_0000.ptau" "$BUILD/pot11_0001.ptau" \
    --name="RAVE Local Contribution" -v -e="RAVE MVP entropy"
  $SNARKJS powersoftau prepare phase2 "$BUILD/pot11_0001.ptau" "$BUILD/pot11_final.ptau" -v
fi

echo "[3/6] Groth16 circuit-specific setup"
$SNARKJS groth16 setup "$BUILD/commitment.r1cs" "$BUILD/pot11_final.ptau" "$BUILD/circuit_0000.zkey"
$SNARKJS zkey contribute "$BUILD/circuit_0000.zkey" "$BUILD/circuit_final.zkey" \
  --name="RAVE Phase 2" -v -e="RAVE MVP entropy"

echo "[4/6] Export verification key + Solidity Groth16Verifier"
$SNARKJS zkey export verificationkey "$BUILD/circuit_final.zkey" "$BUILD/verification_key.json"
$SNARKJS zkey export solidityverifier "$BUILD/circuit_final.zkey" contracts/Groth16Verifier.sol

echo "[5/6] Bundle browser proving assets"
cp "$BUILD/commitment_js/commitment.wasm" "$VENDOR/commitment.wasm"
cp "$BUILD/circuit_final.zkey" "$VENDOR/circuit_final.zkey"
cp "$BUILD/verification_key.json" "$VENDOR/verification_key.json"
cp node_modules/snarkjs/build/snarkjs.min.js extension/vendor/snarkjs.min.js
cp node_modules/ethers/dist/ethers.umd.min.js extension/vendor/ethers.umd.min.js
node scripts/gen-poseidon-js.js

echo "[6/6] Self-test proof generation + off-chain verification"
node zk-circuit/selftest.js
echo "ZK setup complete."
