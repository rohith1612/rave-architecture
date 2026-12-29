// The demo issuer lives in the browser. Order IDs and nonces are never persisted.
const RAVE_ZK = (() => {
  const APP_SECRET = 0x5472757374436861696e4d5650n;
  const asset = path => chrome.runtime.getURL(path);
  const rpc = "http://127.0.0.1:8545";
  const orderField = id => BigInt(ethers.id(id)) % BigInt(P);
  const orderTag = id => String(poseidon2(orderField(id), APP_SECRET));
  const samples = ["88421", "90155", "77310", "64208"].map(n => orderTag(`ORD-2026-${n}`));
  let issuedTag, verificationKey;
  // Store-specific SKUs differ. The demo receipt associates one order with one or more GTINs.
  const storageKey = gtin => `purchase:${gtin || "sample"}`;

  function issueOrder(receipt) {
    const order = /^ORD-2026-\d{6}$/.test(receipt) ? receipt
      : `ORD-2026-${100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000}`;
    issuedTag = orderTag(order);
    return order;
  }

  async function verify(bundle) {
    if (!bundle?.proof || !Array.isArray(bundle.publicSignals) || bundle.publicSignals.length !== 2 ||
        bundle.commitment !== bundle.publicSignals[0] || bundle.nullifier !== bundle.publicSignals[1]) return false;
    verificationKey ??= await (await fetch(asset("vendor/zk/verification_key.json"))).json();
    return snarkjs.groth16.verify(verificationKey, bundle.publicSignals, bundle.proof);
  }

  async function verifiedPurchases() {
    const saved = await chrome.storage.local.get(null);
    const checked = {};
    for (const [key, bundle] of Object.entries(saved)) {
      const gtin = key.match(/^purchase:(\d{13})$/)?.[1];
      if (!gtin || !Array.isArray(bundle?.items) || !bundle.items.includes(gtin) || !RAVE_STORES.supported(bundle.source)) continue;
      if (await verify(bundle).catch(() => false)) checked[key] = bundle;
    }
    // A store can show the checked badge again on navigation within this session.
    // The worker compares each cached record to the current proof before using it.
    await chrome.storage.session.set({checkedPurchases: checked});
    return checked;
  }

  async function prove(id) {
    const t0 = performance.now();
    const nullifier = orderTag(id);
    if (nullifier !== issuedTag && !samples.includes(nullifier)) {
      throw new Error("Order not found. Choose “New sample” and try again.");
    }
    const nonce = BigInt(ethers.hexlify(crypto.getRandomValues(new Uint8Array(16))));
    const field = orderField(id);
    const commitment = String(poseidon2(field, nonce));
    const input = {orderId: String(field), nonce: String(nonce), appSecret: String(APP_SECRET), commitment, nullifier};
    const {proof, publicSignals} = await snarkjs.groth16.fullProve(
      input, asset("vendor/zk/commitment.wasm"), asset("vendor/zk/circuit_final.zkey")
    );
    const bundle = {proof, publicSignals, commitment, nullifier};
    if (!await verify(bundle)) throw new Error("Local Groth16 verification failed.");
    return {...bundle, localMs: Math.round(performance.now() - t0)};
  }

  async function verifyOnChain({proof, publicSignals}) {
    // Only an absent testnet allows local-only mode. A contract rejection is final.
    let response;
    try {
      response = await fetch(rpc, {
        method: "POST", headers: {"Content-Type": "application/json"}, signal: AbortSignal.timeout(1600),
        body: JSON.stringify({id: 1, jsonrpc: "2.0", method: "eth_chainId", params: []}),
      });
    } catch { return {onChain: false}; }
    if (response.status === 502) return {onChain: false};
    if (Number((await response.json()).result) !== 31337) throw new Error("Select the local Hardhat network (31337).");
    const info = await (await fetch(asset("vendor/contract.json"), {cache: "no-store"})).json();
    const provider = new ethers.JsonRpcProvider(rpc, 31337, {staticNetwork: true});
    try {
      const contract = new ethers.Contract(info.address, info.abi, provider);
      const accounts = await provider.listAccounts();
      const badges = await Promise.all(accounts.map(account => contract.getBadgeStatus(account.address)));
      const signer = accounts[badges.findIndex(badge => !badge.hasBadge)];
      if (!signer) throw new Error("All demo wallets have badges. Redeploy the demo contract.");
      const args = [proof.pi_a.slice(0, 2), proof.pi_b.slice(0, 2).map(([a, b]) => [b, a]),
                    proof.pi_c.slice(0, 2), publicSignals];
      const mint = contract.connect(signer).verifyAndMint;
      await mint.staticCall(...args);
      const receipt = await (await mint(...args)).wait(1, 12000);
      const event = receipt.logs.find(log => log.eventName === "VerifiedPurchaseMinted");
      if (!event || event.args.commitment.toString() !== publicSignals[0] ||
          BigInt(event.args.nullifierHash).toString() !== publicSignals[1]) {
        throw new Error("Badge receipt does not match this proof.");
      }
      return {onChain: true, tokenId: Number(event.args.tokenId), wallet: signer.address,
              contract: info.address, txHash: receipt.hash, blockNumber: receipt.blockNumber};
    } catch (err) {
      if (/Nullifier already used/.test(err.message)) throw new Error("Order already verified. Choose “New sample” to try another order.");
      throw new Error(err.reason || err.shortMessage || err.message);
    } finally { provider.destroy(); }
  }

  return {issueOrder, prove, verify, verifyOnChain, storageKey, verifiedPurchases};
})();
