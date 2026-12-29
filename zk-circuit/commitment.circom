pragma circom 2.0.0;

// RAVE minimal commitment-based Groth16 circuit (MVP).
// Proves knowledge of (orderId, nonce) matching a public commitment,
// and derives a deterministic public nullifier for double-mint protection
// without revealing the Order ID.
//
// MVP note: uses ZK-friendly Poseidon instead of SHA-256 so that the full
// trusted setup can be generated locally in seconds (see README).

include "../node_modules/circomlib/circuits/poseidon.circom";

template PurchaseCommitment() {
    signal input orderId;      // private: keccak(orderIdString) mod BN128_ORDER
    signal input nonce;        // private: random salt generated in-browser
    signal input appSecret;    // private: project domain-separation constant

    signal input commitment;   // public: Poseidon(orderId, nonce)
    signal input nullifier;    // public: Poseidon(orderId, appSecret)

    component commitHash = Poseidon(2);
    commitHash.inputs[0] <== orderId;
    commitHash.inputs[1] <== nonce;
    commitHash.out === commitment;

    component nullifierHash = Poseidon(2);
    nullifierHash.inputs[0] <== orderId;
    nullifierHash.inputs[1] <== appSecret;
    nullifierHash.out === nullifier;
}

component main { public [commitment, nullifier] } = PurchaseCommitment();
