/* RAVE MVP Dashboard — AI analysis + in-browser Groth16 proving + on-chain badge */
const APP_SECRET = 0x5472757374436861696e4d5650n; // "stable demo domain" (matches zk-circuit/selftest.js)
const SERVER = "http://127.0.0.1:5000";
const RPC = "http://127.0.0.1:8545";
const WASM_URL = "/vendor/zk/commitment.wasm";
const ZKEY_URL = "/vendor/zk/circuit_final.zkey";
const DEMO_ORDERS = ["ORD-2026-88421", "ORD-2026-90155", "ORD-2026-77310", "ORD-2026-64208"];

const state = {
  scans: [],
  selectedId: new URLSearchParams(location.search).get("scan"),
  analysis: null,
  filter: "all",
  contract: null,
  signer: null,
  signerLabel: "",
  proofBundle: null,
};

const $ = id => document.getElementById(id);

async function api(path, options = {}) {
  const url = path.startsWith("/vendor/") ? chrome.runtime.getURL(path) : SERVER + path;
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function verdictClass(v) {
  return v === "Trusted" ? "good" : v === "Caution" ? "warn" : "bad";
}

function shortHex(s, n = 10) {
  if (!s) return "—";
  const str = String(s);
  return str.length > n * 2 + 3 ? `${str.slice(0, n)}…${str.slice(-6)}` : str;
}

/* -------------------- PRODUCTS + AI ANALYSIS -------------------- */

async function showPurchase(scan) {
  $("purchaseStatus").textContent = "Anyone can analyse reviews. Verify this item in the popup to write a review.";
  if (!scan?.demo) return;
  const purchases = await RAVE_ZK.verifiedPurchases();
  if (state.analysis !== scan) return;
  const zkGate = purchases[RAVE_ZK.storageKey(scan.product.gtin)];
  const reviewer = RAVE_STORES.profile(purchases);
  if (zkGate) {
    const badge = zkGate.onChain
      ? `Purchase badge #${Number(zkGate.tokenId)} issued`
      : "Verified on this device only. The badge service is offline.";
    $("purchaseStatus").innerHTML = `<strong>✓ Purchase verified · ${escapeHtml(scan.product.title)}</strong><span>Verified via ${escapeHtml(zkGate.source)} · ${badge}</span>`;
  } else if (reviewer) {
    $("purchaseStatus").textContent = `Verified reviewer via ${reviewer.source} · Verify this item to write a review.`;
  }
}

async function loadProducts() {
  state.scans = await RAVE_SCANS.list();
  $("graphLink").hidden = $("graph").hidden = $("analysisDetails").hidden = !state.scans.length;
  if (!state.scans.length) {
    state.analysis = null;
    showPurchase(null);
    $("analysisSource").textContent = "RAVE EXTENSION · THIS SESSION";
    $("productGrid").innerHTML = `<div class="skeleton-card">No scans yet. Open a product in the
      <a href="${SERVER}/" target="_blank" rel="noopener">demo store</a>, click the RAVE toolbar icon
      and choose <b>Analyse reviews</b>. No purchase proof needed.</div>`;
    return;
  }
  selectProduct(state.scans.find(s => s.scanId === state.selectedId) || state.scans[0]);
}

function renderProducts() {
  $("productGrid").innerHTML = state.scans.map(scan => {
    const {product: p, summary: s} = scan;
    return `<button class="product-card ${scan.scanId === state.selectedId ? "active" : ""}" data-product="${escapeHtml(p.id)}">
      <img class="product-image" src="${RAVE_SCANS.image(scan)}" alt="">
      <div class="product-info">
        <div class="product-name">${escapeHtml(p.title)}</div>
        <div class="product-sub">${escapeHtml(p.store)} · ${s.totalReviews} reviews · ${s.suspiciousCount} flagged</div>
      </div>
      <div class="product-score">
        <div style="color:var(--${verdictClass(s.verdict)})"><strong>${s.trustScore}</strong></div>
        <span class="pill ${verdictClass(s.verdict)}">${escapeHtml(s.verdict)}</span>
      </div>
    </button>`;
  }).join("");
  document.querySelectorAll(".product-card").forEach((el, i) =>
    el.addEventListener("click", () => selectProduct(state.scans[i])));
}

function selectProduct(result) {
  state.selectedId = result.scanId;
  history.replaceState(null, "", RAVE_SCANS.url(result) + location.hash);
  renderProducts();
  $("analysisSource").textContent = result.analysisId
    ? `RAVE EXTENSION · ${result.product.store.toUpperCase()} SCAN #${result.analysisId}` : "RAVE EXTENSION · ON-DEVICE SCAN";
  state.analysis = result;
  renderAnalysis(result);
  showPurchase(result);
}

function renderAnalysis(r) {
  const s = r.summary;
  $("productLabel").textContent = `· ${r.product.title}`;
  $("scoreNum").textContent = s.trustScore;
  const color = s.verdict === "Trusted" ? "#0fab7a" : s.verdict === "Caution" ? "#f5a01d" : "#ee4965";
  const arc = $("gaugeArc");
  arc.style.stroke = color;
  arc.style.strokeDashoffset = String(414.7 * (1 - s.trustScore / 100));
  const pill = $("verdictPill");
  pill.textContent = s.verdict;
  pill.className = `verdict-pill ${verdictClass(s.verdict)}`;
  $("scoreFormula").textContent = "55% language · 45% graph + cluster penalty";

  $("metricsGrid").innerHTML = [
    ["NLP linguistic risk", `${Math.round(s.nlpRisk * 100)}%`],
    ["Graph/behaviour risk", `${Math.round(s.graphRisk * 100)}%`],
    ["Cluster penalty", `+${Math.round((s.clusterPenalty || 0) * 100)}%`],
    ["Suspicious reviews", `${s.suspiciousCount} / ${s.totalReviews} (${s.suspiciousRate}%)`],
  ].map(([k, v]) => `<div class="metric"><span>${k}</span><strong>${v}</strong></div>`).join("");

  $("ragEngine").textContent = r.explanation.engine;
  $("explanationText").textContent = r.explanation.text.split("Score computed as")[0].trim();
  $("evidenceList").innerHTML = r.explanation.evidence.map(e => `
    <div class="evidence-item">
      <div class="ev-top"><span class="ev-id">[${e.id}]</span><span class="ev-title">${escapeHtml(e.title)}</span>
        <span class="ev-source">${escapeHtml(e.source)}</span></div>
      <div class="ev-text">${escapeHtml(e.text)}</div>
    </div>`).join("");

  const gs = r.graph.stats;
  $("graphStats").innerHTML = [
    ["Graph nodes", gs.nodes], ["Edges", gs.edges], ["Largest cluster", gs.largestCluster],
    ["Burst", gs.burstDetected ? `${gs.burstWindowMinutes} min` : "none"],
    ["Mean rating", `${gs.meanRating} ★`],
  ].map(([k, v]) => `<span class="stat-chip">${k}: <strong>${v}</strong></span>`).join("");

  renderGraph(r.graph);
  renderClusters(r.graph);
  renderReviews(r);
}

function renderGraph(graph) {
  const W = 640, H = 300, cx = W / 2, cy = H / 2, radius = 116;
  const reviewers = graph.nodes.filter(n => n.kind === "reviewer");
  const pos = {};
  reviewers.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / Math.max(reviewers.length, 1) - Math.PI / 2;
    pos[n.id] = { x: cx + radius * Math.cos(angle), y: cy + radius * 0.92 * Math.sin(angle) };
  });

  const edges = graph.edges.map(e => {
    const p = pos[e.target];
    const stroke = e.risk >= 0.45 ? "rgba(251,113,133,.75)" : "rgba(108,140,255,.35)";
    return `<line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}"
      stroke="${stroke}" stroke-width="${e.risk >= 0.45 ? 2 : 1.2}" />`;
  }).join("");

  // Draw cluster chords between reviewers in the same cluster
  const chords = [];
  (graph.clusters || []).forEach(c => {
    for (let i = 0; i < c.members.length; i++) {
      for (let j = i + 1; j < c.members.length; j++) {
        const a = pos[c.members[i]], b = pos[c.members[j]];
        if (a && b) chords.push(`<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}"
          x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#fb7185" stroke-width="1.6"
          stroke-dasharray="4 3" opacity=".85" />`);
      }
    }
  });

  const nodes = reviewers.map(n => {
    const p = pos[n.id];
    const flagged = n.risk >= 0.45;
    const fill = flagged ? "#ee4965" : "#0fab7a";
    const r = flagged ? 8.5 : 6.5;
    return `<g><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}"
        fill="${fill}" stroke="white" stroke-width="2" />
      <title>${escapeHtml(n.label)} · ${n.id} · graph risk ${Math.round(n.risk * 100)}%
        ${n.cluster ? `· cluster ${n.cluster}` : ""}</title>
      <text x="${p.x.toFixed(1)}" y="${(p.y + (p.y < cy ? -13 : 20)).toFixed(1)}"
        text-anchor="middle" fill="${flagged ? "#b62643" : "#56566a"}" font-size="10.5"
        font-family="ui-monospace, monospace">${escapeHtml(n.label.slice(0, 14))}</text></g>`;
  }).join("");

  $("graphCanvas").innerHTML = `<svg viewBox="0 0 ${W} ${H}">
    ${edges}${chords.join("")}
    <circle cx="${cx}" cy="${cy}" r="28" fill="#603af0" stroke="white" stroke-width="3" />
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="white" font-size="10" font-weight="800">PRODUCT</text>
    <title>${escapeHtml(graph.nodes[0]?.id || "Product")}</title>
    ${nodes}
  </svg>`;
}

function renderClusters(graph) {
  if (!graph.clusters.length) {
    $("clusterList").innerHTML = `<div class="empty-ok">✓ No duplicate-text reviewer clusters detected for this listing.</div>`;
    return;
  }
  $("clusterList").innerHTML = graph.clusters.map(c => `
    <div class="cluster-item">
      <div class="cl-head"><span class="cl-id">${c.id}</span>
        <span class="pill bad">${c.size} coordinated accounts</span>
        <span class="muted">risk ${Math.round(c.risk * 100)}%</span></div>
      <div class="muted">Shared text: “${escapeHtml(c.sampleText)}”</div>
      <p>Members: ${c.members.map(escapeHtml).join(", ")}</p>
      ${graph.stats.burstDetected ? `<p>⚡ Time burst: ${graph.stats.burstWindowMinutes} minutes between first and last review in the window.</p>` : ""}
    </div>`).join("");
}

function renderReviews(r) {
  const verified = r.reviews.filter(x => x.verifiedPurchase).length;
  $("reviewCountLabel").textContent = r.demo ? `· ${verified} of ${r.reviews.length} verified purchases` : `· ${r.reviews.length} reviews`;
  const rows = r.reviews.filter(x => state.filter === "all" || x.trust_score < 75);
  $("reviewsBody").innerHTML = rows.map(x => {
    const c = x.trust_score >= 75 ? "#34d399" : x.trust_score >= 50 ? "#fbbf24" : "#fb7185";
    const flags = x.all_flags.length
      ? x.all_flags.map(f => `<span class="flag-chip" title="${escapeHtml(f.label)}: ${escapeHtml(f.evidence)}">${escapeHtml(f.code)}</span>`).join("")
      : `<span class="flag-chip clean">NO FLAGS</span>`;
    return `<tr>
      <td><code>${escapeHtml(x.reviewerHash)}</code><span class="review-author">${escapeHtml(x.author)}</span>
          ${x.verifiedPurchase == null ? "" : `<span class="buyer-status ${x.verifiedPurchase ? "verified" : ""}">${x.verifiedVia ? `✓ Verified via ${escapeHtml(x.verifiedVia)}` : x.verifiedPurchase ? "✓ Verified purchase" : "Purchase unverified"}</span>`}</td>
      <td>${"★".repeat(x.rating)}${"☆".repeat(5 - x.rating)}</td>
      <td class="review-text">${escapeHtml(x.clean_text)}</td>
      <td>${Math.round(x.nlp_risk * 100)}%</td>
      <td>${Math.round(x.graph_risk * 100)}%</td>
      <td><strong style="color:${c}">${x.trust_score}</strong><div class="score-bar"><i style="width:${x.trust_score}%;background:${c}"></i></div></td>
      <td><span class="pill ${verdictClass(x.verdict)}">${x.verdict}</span></td>
      <td>${flags}</td>
    </tr>`;
  }).join("");
}

/* -------------------- IN-BROWSER ZK PROVER -------------------- */

function orderFieldFromString(orderId) {
  return BigInt(ethers.id(orderId)) % BigInt(P);
}

function randomNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let hex = "0x";
  bytes.forEach(b => { hex += b.toString(16).padStart(2, "0"); });
  return BigInt(hex) % BigInt(P);
}

function refreshLocalSecrets() {
  state.proofBundle = null;
  const orderId = $("orderInput").value.trim() || DEMO_ORDERS[0];
  const orderIdField = orderFieldFromString(orderId);
  const nonce = randomNonce();
  const commitment = poseidon2(orderIdField, nonce);
  const nullifier = poseidon2(orderIdField, APP_SECRET);
  $("orderFieldVal").textContent = shortHex(orderIdField.toString(), 14);
  $("nonceVal").textContent = shortHex(nonce.toString(), 14);
  $("commitmentVal").textContent = shortHex(commitment, 16);
  $("nullifierVal").textContent = shortHex(nullifier, 16);
  $("proofStatusVal").textContent = "not generated";
  $("verifyBtn").disabled = true;
  setNote("proveStatus", "Order ID and nonce stay in this browser tab. Only the proof + public signals are shared.", "");
  return { orderId, orderIdField, nonce, commitment, nullifier };
}

function setNote(id, text, kind = "") {
  const el = $(id);
  el.textContent = text;
  el.className = `step-note ${kind}`;
}

async function generateProof() {
  try {
    const secret = refreshLocalSecrets();
    setNote("proveStatus", "Generating Groth16 proof locally with snarkjs WASM…", "");
    $("proveBtn").disabled = true;
    const t0 = performance.now();
    const input = {
      orderId: secret.orderIdField.toString(),
      nonce: secret.nonce.toString(),
      appSecret: APP_SECRET.toString(),
      commitment: secret.commitment,
      nullifier: secret.nullifier,
    };
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM_URL, ZKEY_URL);
    const key = await api("/vendor/zk/verification_key.json");
    if (!await snarkjs.groth16.verify(key, publicSignals, proof)) throw new Error("Invalid local proof");
    const ms = Math.round(performance.now() - t0);
    state.proofBundle = { proof, publicSignals, ...secret };
    $("proofStatusVal").textContent = `VALID · ${ms} ms`;
    $("verifyBtn").disabled = false;
    setNote("proveStatus", `✓ Proof generated in ${ms} ms in-browser. Public signals: [commitment, nullifier]. Order ID was not transmitted.`, "ok");
    return state.proofBundle;
  } catch (err) {
    setNote("proveStatus", `Proof generation failed: ${err.message}`, "err");
    throw err;
  } finally {
    $("proveBtn").disabled = false;
  }
}

function proofToContractArgs(proof, publicSignals) {
  // snarkjs pi_b G2 coordinates are stored [x1,x0],[y1,y0]; Solidity expects [x0,x1],[y0,y1].
  return [
    [proof.pi_a[0], proof.pi_a[1]],
    [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]],
    [proof.pi_c[0], proof.pi_c[1]],
    [publicSignals[0], publicSignals[1]],
  ];
}

async function ensureSigner() {
  if (state.signer) return state.signer;
  return connectDemoWallet();
}

async function connectDemoWallet() {
  try {
    const provider = new ethers.JsonRpcProvider(RPC);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== 31337) throw new Error(`Expected chainId 31337, got ${network.chainId}`);
    const accounts = await provider.listAccounts();
    const contract = getContract(provider);
    const statuses = await Promise.all(accounts.map(a => contract.getBadgeStatus(a.address)));
    const chosenIndex = statuses.findIndex(s => !s.hasBadge);
    const chosen = accounts[chosenIndex];
    if (!chosen) throw new Error("All demo accounts already have badges. Run npm run deploy and reload RAVE.");
    state.signer = chosen;
    state.signerLabel = `Hardhat #${chosenIndex} (${shortHex(chosen.address, 6)})`;
    $("walletStatus").textContent = state.signerLabel;
    setNote("verifyStatus", `Connected to local Hardhat node (chain ${network.chainId}).`, "ok");
    await refreshBadgeStatus();
    return state.signer;
  } catch (err) {
    setNote("verifyStatus", `Hardhat node unreachable: ${err.message}. Run scripts/start-all.sh.`, "err");
    throw err;
  }
}

async function connectMetaMask() {
  if (!window.ethereum) {
    setNote("verifyStatus", "MetaMask not detected; use the Hardhat Demo Wallet instead.", "err");
    return;
  }
  try {
    const provider = new ethers.BrowserProvider(window.ethereum);
    await provider.send("eth_requestAccounts", []);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== 31337) throw new Error("Select localhost:8545 (31337) in MetaMask.");
    state.signer = await provider.getSigner();
    state.signerLabel = `MetaMask (${shortHex(await state.signer.getAddress(), 6)})`;
    $("walletStatus").textContent = `${state.signerLabel} · chain ${network.chainId}`;
    setNote("verifyStatus", `MetaMask connected (chain ${network.chainId}).`, "ok");
    await refreshBadgeStatus();
  } catch (err) {
    setNote("verifyStatus", `MetaMask connection failed: ${err.shortMessage || err.message}`, "err");
  }
}

function getContract(signer) {
  if (!state.contract?.abi || !state.contract?.address) {
    throw new Error("Contract not deployed — run scripts/deploy.js against Hardhat node");
  }
  return new ethers.Contract(state.contract.address, state.contract.abi, signer);
}

async function refreshBadgeStatus() {
  if (!state.contract?.address || !state.signer) return;
  try {
    const contract = getContract(state.signer);
    const addr = await state.signer.getAddress();
    const [hasBadge, tokenId, blockNumber, nullifierHash] = await contract.getBadgeStatus(addr);
    $("badgeStatusVal").textContent = hasBadge
      ? `VERIFIED · Soulbound #${tokenId} · nullifier ${shortHex(nullifierHash, 8)}`
      : "No badge yet";
    $("contractAddrVal").textContent = shortHex(state.contract.address, 12);
  } catch (err) {
    $("badgeStatusVal").textContent = `Error: ${err.shortMessage || err.message}`;
  }
}

async function verifyOnChain({ replay = false, tampered = false, freshProof = false } = {}) {
  const signer = await ensureSigner();
  let bundle = freshProof ? await generateProof() : state.proofBundle;
  if (!bundle) bundle = await generateProof();

  let signals = [...bundle.publicSignals];
  if (tampered) signals[0] = (BigInt(signals[0]) + 1n).toString();

  const contract = getContract(signer);
  const args = proofToContractArgs(bundle.proof, signals);
  setNote("verifyStatus", "Calling verifyAndMint() on RAVESBT…", "");

  try {
    // Simulate first to surface clean revert reasons (invalid proof / nullifier reuse)
    await contract.verifyAndMint.staticCall(...args);
    const tx = await contract.verifyAndMint(...args);
    const receipt = await tx.wait();
    const minted = receipt.logs
      .map(log => { try { return contract.interface.parseLog(log); } catch { return null; } })
      .find(ev => ev?.name === "VerifiedPurchaseMinted");

    $("txHashVal").textContent = shortHex(tx.hash, 14);
    $("blockNumVal").textContent = String(receipt.blockNumber);
    setNote("verifyStatus", `✓ On-chain Groth16 verification PASSED · badge #${minted?.args.tokenId} minted at block ${receipt.blockNumber} · Order ID never disclosed.`, "ok");
    await refreshBadgeStatus();
    await api("/verify", {method: "POST", body: JSON.stringify({txHash: tx.hash})}).catch(() => {});
    await loadAudit();
  } catch (err) {
    const reason = err.reason || err.shortMessage || err.message;
    setNote("verifyStatus", `✗ Contract rejected verification: ${reason}`, "err");
    await api("/api/zk/attest", {
      method: "POST",
      body: JSON.stringify({
        commitment: signals[0], nullifier: signals[1],
        status: tampered ? "REJECTED_INVALID_PROOF" : "REJECTED_NULLIFIER_OR_BADGE",
      }),
    }).catch(() => {});
    await loadAudit();
  }
}

async function loadAudit() {
  try {
    const data = await api("/api/audit");
    if (!data.records.length) {
      $("auditList").textContent = "No verifications yet.";
      return;
    }
    $("auditList").innerHTML = data.records.map(r => `
      <div class="audit-row">
        <span class="pill ${r.status === "VERIFIED_ON_CHAIN" ? "good" : "bad"}">${escapeHtml(r.status)}</span>
        <span class="muted">commitment</span><code>${escapeHtml(shortHex(r.commitment, 10))}</code>
        <span class="muted">nullifier</span><code>${escapeHtml(shortHex(r.nullifier, 10))}</code>
        ${r.tx_hash ? `<span class="muted">tx</span><code>${escapeHtml(shortHex(r.tx_hash, 10))}</code>` : ""}
        ${r.block_number ? `<span class="muted">block</span><strong>${Number(r.block_number)}</strong>` : ""}
      </div>`).join("");
  } catch { $("auditList").textContent = "Local audit service offline."; }
}

async function checkChain() {
  const pill = $("chainStatus");
  const dot = pill.querySelector(".dot"), label = pill.querySelector("span:last-child");
  try {
    const response = await fetch(RPC, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    const data = await response.json();
    if (data.result && parseInt(data.result, 16) === 31337) {
      dot.className = "dot on";
      label.textContent = "Hardhat Local · 31337";
      if (state.contract?.address) $("contractAddrVal").textContent = shortHex(state.contract.address, 12);
    } else {
      dot.className = "dot off";
      label.textContent = "Wrong chain (need 31337)";
    }
  } catch {
    dot.className = "dot off";
    label.textContent = "Hardhat node offline";
  }
}

/* -------------------- ARCHITECTURE PANEL -------------------- */

const ARCH_LAYERS = [
  { n: "01", title: "Presentation", desc: "Orbit and Harbor display separate listings. RAVE shows the same reviewer badge on both stores and compares their review scores.", tech: ["HTML", "Tailwind CSS", "ethers.js"] },
  { n: "02", title: "Browser extension", desc: "The content script reads the visible reviews and highlights suspicious ones. Matching barcodes and a verified proof unlock posting across stores.", tech: ["Manifest V3", "DOM", "Local NLP"] },
  { n: "03", title: "Application", desc: "Flask routes the demo's public data to the analysis controller, returns saved results and checks receipts against the contract.", tech: ["/extract", "/analyze", "/results", "/verify"] },
  { n: "04", title: "Review intelligence", desc: "Phase 1 combines language rules with duplicate clusters and posting bursts. A local sentiment transformer is optional.", tech: ["NLP", "NetworkX", "Weighted fusion"] },
  { n: "05", title: "Knowledge & explanation", desc: "Product details and detected signals guide retrieval. The demo uses a cited template, with optional local model generation.", tech: ["LangChain", "FAISS", "Ollama (optional)"] },
  { n: "06", title: "Data", desc: "SQLite stores public reviews with hashed reviewer IDs, score snapshots and verified mint receipts. No order ID or nonce is stored.", tech: ["reviews", "analyses", "verified_badges"] },
  { n: "07", title: "ZK & blockchain", desc: "The extension proves a demo order commitment. A local wallet calls verifyAndMint on Hardhat. The verifier checks the proof before issuing a soulbound badge.", tech: ["Circom", "snarkjs", "Groth16", "Hardhat"] },
];

function renderArchitecture() {
  $("archGrid").innerHTML = ARCH_LAYERS.map(a => `
    <div class="arch-card">
      <div class="arch-num">LAYER ${a.n}</div>
      <h3>${a.title}</h3>
      <p>${a.desc}</p>
      <div class="arch-stack">${a.tech.map(t => `<span>${t}</span>`).join("")}</div>
    </div>`).join("");
}

/* -------------------- INIT -------------------- */

async function init() {
  renderArchitecture();
  $("sampleOrders").innerHTML = DEMO_ORDERS.map(o =>
    `<button class="sample-order-btn" data-order="${o}">${o}</button>`).join("");
  document.querySelectorAll(".sample-order-btn").forEach(b =>
    b.addEventListener("click", () => { $("orderInput").value = b.dataset.order; refreshLocalSecrets(); }));
  $("orderInput").addEventListener("input", refreshLocalSecrets);
  $("randomOrderBtn").addEventListener("click", () => {
    $("orderInput").value = "ORD-2026-" + Math.floor(10000 + Math.random() * 89999);
    refreshLocalSecrets();
  });
  document.querySelectorAll(".filter-btn").forEach(b => b.addEventListener("click", () => {
    state.filter = b.dataset.filter;
    document.querySelectorAll(".filter-btn").forEach(x => x.classList.toggle("active", x === b));
    if (state.analysis) renderReviews(state.analysis);
  }));

  $("proveBtn").addEventListener("click", () => generateProof().catch(() => {}));
  $("verifyBtn").addEventListener("click", () => verifyOnChain().catch(() => {}));
  // Negative tests use a fresh demo account so the wallet-level check does not
  // mask the nullifier / proof-level rejection we want to show.
  $("replayBtn").addEventListener("click", async () => {
    if (state.contract) await connectDemoWallet().catch(() => {});
    await verifyOnChain({ replay: true }).catch(() => {});
  });
  $("tamperBtn").addEventListener("click", async () => {
    if (state.contract) await connectDemoWallet().catch(() => {});
    $("orderInput").value = "ORD-TAMPER-" + Date.now();
    await generateProof().catch(() => {});
    await verifyOnChain({ tampered: true }).catch(() => {});
  });
  $("demoWalletBtn").addEventListener("click", () => connectDemoWallet().catch(() => {}));
  $("metamaskBtn").hidden = !window.ethereum;
  $("metamaskBtn").addEventListener("click", connectMetaMask);

  refreshLocalSecrets();
  try {
    state.contract = await api("/vendor/contract.json");
  } catch { /* contract not deployed yet */ }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes.scans) loadProducts();
    if (area === "local" && Object.keys(changes).some(key => key.startsWith("purchase:"))) {
      showPurchase(state.analysis);
      loadAudit();
    }
  });
  await Promise.all([loadProducts(), checkChain(), loadAudit()]);
}

init();
