#!/usr/bin/env node
// Generates a zero-dependency, browser-compatible Poseidon (BN128, t=3) module
// from circomlibjs reference constants. Used by the in-browser ZK prover so the
// private Order ID / nonce never leave the browser.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const constants = require(path.join(ROOT, 'node_modules/circomlibjs/src/poseidon_constants.json'));
const C = constants.C[1]; // t = 3 (two inputs)
const M = constants.M[1];

const out = `// Auto-generated from circomlibjs Poseidon BN128 constants (t=3).
// Standalone BigInt implementation for in-browser commitment / nullifier hashing.
const P = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
const C = ${JSON.stringify(C)}.map(BigInt);
const M = ${JSON.stringify(M)}.map(row => row.map(BigInt));
const N_ROUNDS_F = 8;
const N_ROUNDS_P = 57; // t = 3

const mod = a => ((a % P) + P) % P;
const pow5 = a => { const a2 = mod(a * a); const a4 = mod(a2 * a2); return mod(a4 * a); };

/** Poseidon hash of exactly two field elements (returns decimal string). */
function poseidon2(a, b) {
  let state = [0n, mod(BigInt(a)), mod(BigInt(b))];
  const t = 3;
  for (let r = 0; r < N_ROUNDS_F + N_ROUNDS_P; r++) {
    state = state.map((v, i) => mod(v + C[r * t + i]));
    if (r < N_ROUNDS_F / 2 || r >= N_ROUNDS_F / 2 + N_ROUNDS_P) {
      state = state.map(pow5);
    } else {
      state[0] = pow5(state[0]);
    }
    state = state.map((_, i) =>
      M[i].reduce((acc, m, j) => mod(acc + m * state[j]), 0n)
    );
  }
  return state[0].toString();
}

if (typeof module !== 'undefined' && module.exports) module.exports = { poseidon2, P };
`;

fs.mkdirSync(path.join(ROOT, 'extension/vendor'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'extension/vendor/poseidon.js'), out);
console.log('Generated extension/vendor/poseidon.js');
