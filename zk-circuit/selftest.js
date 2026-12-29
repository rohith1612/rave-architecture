#!/usr/bin/env node
// End-to-end off-chain ZK self-test: Poseidon commitment -> Groth16 proof -> verify.
const path = require('path');
const snarkjs = require('snarkjs');
const { poseidon2, P } = require('../extension/vendor/poseidon.js');

const ROOT = path.resolve(__dirname, '..');
const WASM = path.join(ROOT, 'extension/vendor/zk/commitment.wasm');
const ZKEY = path.join(ROOT, 'extension/vendor/zk/circuit_final.zkey');
const VKEY = require(path.join(ROOT, 'extension/vendor/zk/verification_key.json'));

const APP_SECRET = 0x5472757374436861696e4d5650n; // "stable demo domain"

function orderField(orderIdString) {
  // keccak256(orderId) mod BN128 prime, computed with Node crypto via ethers
  const { id } = require('ethers');
  return BigInt(id(orderIdString)) % P;
}

async function main() {
  const orderId = orderField('ORD-2026-88421');
  const nonce = BigInt('0x' + require('crypto').randomBytes(16).toString('hex')) % P;
  const commitment = poseidon2(orderId, nonce);
  const nullifier = poseidon2(orderId, APP_SECRET);

  const input = {
    orderId: orderId.toString(),
    nonce: nonce.toString(),
    appSecret: APP_SECRET.toString(),
    commitment,
    nullifier,
  };

  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  const elapsed = Date.now() - t0;

  const ok = await snarkjs.groth16.verify(VKEY, publicSignals, proof);
  if (!ok) throw new Error('Valid proof failed verification');
  if (publicSignals[0] !== commitment || publicSignals[1] !== nullifier) {
    throw new Error('Public signals mismatch');
  }

  // Negative test: tampered public commitment must be rejected
  const badSignals = [(BigInt(commitment) + 1n).toString(), nullifier];
  const badOk = await snarkjs.groth16.verify(VKEY, badSignals, proof);
  if (badOk) throw new Error('Tampered proof accepted!');

  console.log(`ZK self-test PASS (${elapsed}ms) | publicSignals=[C, N] | tampered proof rejected`);
  process.exit(0);
}

main().catch(err => { console.error(err); process.exit(1); });
