#!/usr/bin/env node
// Full end-to-end test: ZK proof -> on-chain verifyAndMint -> negative cases.
const { ethers } = require('ethers');
const snarkjs = require('snarkjs');
const path = require('path');
const { poseidon2, P } = require('../extension/vendor/poseidon.js');

const ROOT = path.resolve(__dirname, '..');
const WASM = path.join(ROOT, 'extension/vendor/zk/commitment.wasm');
const ZKEY = path.join(ROOT, 'extension/vendor/zk/circuit_final.zkey');
const CONTRACT = require('../extension/vendor/contract.json');
const APP_SECRET = 0x5472757374436861696e4d5650n;
const RPC = 'http://127.0.0.1:8545';

function orderField(str) { return BigInt(ethers.id(str)) % BigInt(P); }
function randomNonce() { return BigInt('0x' + require('crypto').randomBytes(16).toString('hex')) % BigInt(P); }

async function prove(orderIdStr, nonceOverride) {
  const of = orderField(orderIdStr);
  const nonce = nonceOverride ?? randomNonce();
  const commitment = poseidon2(of, nonce);
  const nullifier = poseidon2(of, APP_SECRET);
  const { proof, publicSignals } = await snarkjs.groth16.fullProve({
    orderId: of.toString(), nonce: nonce.toString(), appSecret: APP_SECRET.toString(),
    commitment, nullifier,
  }, WASM, ZKEY);
  return {
    proof, publicSignals,
    args: [
      [proof.pi_a[0], proof.pi_a[1]],
      [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]],
      [proof.pi_c[0], proof.pi_c[1]],
      [publicSignals[0], publicSignals[1]],
    ],
  };
}

async function expectRevert(contract, args, expected) {
  try {
    await contract.verifyAndMint.staticCall(...args);
    throw new Error(`Expected revert containing "${expected}", but call succeeded`);
  } catch (err) {
    const msg = err.reason || err.shortMessage || err.message;
    if (!msg.includes(expected)) throw new Error(`Expected "${expected}", got "${msg}"`);
    console.log(`  ✓ Rejected as expected: ${msg}`);
  }
}

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC);
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== 31337) throw new Error('Hardhat node not running on 31337');
  const [wallet0, wallet1] = await provider.listAccounts();
  const contract = new ethers.Contract(CONTRACT.address, CONTRACT.abi, wallet0);

  console.log('1) Valid proof + on-chain verification + badge mint');
  const order = 'ORD-2026-88421';
  const p1 = await prove(order);
  const tx = await contract.verifyAndMint(...p1.args);
  const receipt = await tx.wait();
  const ev = receipt.logs.map(l => { try { return contract.interface.parseLog(l); } catch { return null; } })
    .find(x => x?.name === 'VerifiedPurchaseMinted');
  if (!ev) throw new Error('VerifiedPurchaseMinted event missing');
  const status = await contract.getBadgeStatus(wallet0.address);
  if (!status.hasBadge || status.tokenId !== ev.args.tokenId) throw new Error('Badge status mismatch');
  if (!(await contract.locked(status.tokenId))) throw new Error('Badge should be soulbound (locked)');
  console.log(`  ✓ Verified & minted badge #${status.tokenId} at block ${receipt.blockNumber}, locked=true`);

  console.log('2) Tampered public signal (fresh nullifier) -> Invalid ZK Proof');
  const tampered = await prove('ORD-INVALID-TEST');
  const badArgs = [...tampered.args];
  badArgs[3] = [(BigInt(tampered.publicSignals[0]) + 1n).toString(), tampered.publicSignals[1]];
  await expectRevert(contract.connect(wallet1), badArgs, 'Invalid ZK Proof');

  console.log('3) Fresh proof for same Order ID, different wallet -> Nullifier already used');
  const p2 = await prove(order);
  if (p2.publicSignals[1] !== p1.publicSignals[1]) throw new Error('Nullifier not deterministic');
  await expectRevert(contract.connect(wallet1), p2.args, 'Nullifier already used');

  console.log('4) Same wallet replay -> Badge already issued');
  await expectRevert(contract, p2.args, 'Badge already issued');

  console.log('5) Different Order ID, different wallet -> succeeds');
  const p3 = await prove('ORD-2026-90155');
  const tx2 = await contract.connect(wallet1).verifyAndMint(...p3.args);
  const r2 = await tx2.wait();
  console.log(`  ✓ Second buyer verified at block ${r2.blockNumber}`);

  console.log('\nALL E2E TESTS PASSED');
  process.exit(0);
}

main().catch(err => { console.error(err); process.exit(1); });
