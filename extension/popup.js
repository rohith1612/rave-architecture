const $ = id => document.getElementById(id);
const server = "http://127.0.0.1:5000";
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
// Repeated external <use> loads can keep Chromium's toolbar popup hidden.
// Resolve all icons against one local sprite without delaying the window load event.
async function loadIcons() {
  const response = await fetch("assets/icons.svg");
  const sprite = new DOMParser().parseFromString(await response.text(), "image/svg+xml").documentElement;
  sprite.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
  sprite.setAttribute("aria-hidden", "true");
  document.body.prepend(sprite);
}
loadIcons().catch(() => {}); // Text controls remain usable even if icons are unavailable.
const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));
const short = value => `${String(value).slice(0, 9)}…${String(value).slice(-6)}`;
let gate, tabId, page, rating, writingFor, writingIntent = false, busy = false;
const purchaseKey = () => RAVE_ZK.storageKey(page?.demo ? page.product.id : null);

async function send(type, data = {}) {
  const message = {type, ...data};
  if (!tabId) throw new Error("Open a product page first.");
  return chrome.tabs.sendMessage(tabId, message);
}

async function api(path, payload) {
  const response = await fetch(server + path, {
    signal: AbortSignal.timeout(3500),
    ...(payload ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)} : {}),
  });
  if (!response.ok) throw new Error(`Local API: ${response.status}`);
  return response.json();
}

function note(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", error);
}

function screen(name) {
  $("loading").hidden = true;
  for (const id of ["zkCard", "analysisCard", "compose", "dashboardCard"]) $(id).hidden = id !== name;
  $("zkTab").setAttribute("aria-pressed", String(name === "zkCard"));
  $("analysisTab").setAttribute("aria-pressed", String(name === "analysisCard" || name === "compose"));
  $("dashboardTab").setAttribute("aria-pressed", String(name === "dashboardCard"));
}

function resetResult() {
  $("dashboard").href = RAVE_SCANS.url();
  $("mode").innerHTML = "<i></i>Extension active";
  $("analyseBtn").querySelector("span").textContent = "Analyse reviews";
  $("analyseBtn").disabled = !page;
  $("writeBtn").hidden = !page?.demo || page.posted;
  if (!page) {
    $("result").innerHTML = `<div class="stamp">${icon("scan-line")}</div><h1>Open a product page</h1>
       <p>Visit the demo store and click RAVE on the browser toolbar to check public reviews.</p>`;
  } else {
    $("result").innerHTML = `<div class="stamp">${icon("scan-line")}</div><h1>${esc(page.product.title)}</h1>
       <p>Check public reviews for promotional language, copied text and unusual posting patterns before you buy.</p>`;
  }
}

async function showDashboard() {
  const scans = await RAVE_SCANS.list();
  const totals = [
    ["Products", scans.length],
    ["Reviews", scans.reduce((n, s) => n + s.summary.totalReviews, 0)],
    ["Suspicious", scans.reduce((n, s) => n + s.summary.suspiciousCount, 0)],
  ];
  $("scanHistory").innerHTML = scans.length ? `
    <div class="totals">${totals.map(([label, value]) => `<div><b>${value}</b>${label}</div>`).join("")}</div>
    ${scans.map(scan => {
      const {product, summary: s} = scan;
      return `<a class="scan-row" href="${RAVE_SCANS.url(scan)}" target="_blank" rel="noopener">
        <img src="${RAVE_SCANS.image(scan)}" alt=""><span>${esc(product.title)}
        <small>${esc(s.verdict)} · ${s.suspiciousCount} of ${s.totalReviews} suspicious</small></span>
        <strong style="color:${signals[s.verdict]}">${s.trustScore}</strong>${icon("chevron-right")}</a>`;
    }).join("")}` : `<p>Analyse reviews on a product page to compare your latest scans here.</p>`;
  screen("dashboardCard");
}

function fillOrder(receipt) {
  $("orderInput").value = RAVE_ZK.issueOrder(receipt);
  $("orderSource").textContent = receipt ? "Orbit receipt" : "Sample order";
  $("orderHint").textContent = receipt
    ? `We found a receipt for ${page.product.title}. Verify it to write a review.`
    : `Try a sample order${page?.demo ? ` for ${page.product.title}` : ""}. No payment needed.`;
}

function setGate(bundle) {
  gate = bundle;
  $("verifyForm").hidden = Boolean(gate);
  $("verified").hidden = !gate;
  $("postReview").disabled = !gate;
  $("gatePill").classList.toggle("good", Boolean(gate));
  $("gatePill").innerHTML = gate
    ? `${icon("badge-check")} Verified purchase · ${gate.onChain ? `Badge #${Number(gate.tokenId)}` : "This device only"} ${icon("chevron-right")}`
    : `${icon("eye")} Browsing freely · No proof needed ${icon("chevron-right")}`;
  if (gate) {
    $("orderInput").value = "";
    $("unlocked").textContent = page?.demo
      ? `You can now review ${page.product.title}.`
      : "Your verified purchase is ready. Review analysis stays open on every product page.";
    $("receipt").textContent = gate.onChain
      ? `Purchase badge #${gate.tokenId} issued`
      : "Verified on this device only. The badge service is offline.";
  } else {
    fillOrder(page?.receipt);
    $("proveBtn").disabled = false;
  }
  note("zkNote", "");
}

async function stored() {
  const key = purchaseKey();
  return (await chrome.storage.local.get(key))[key];
}

async function restore(value) {
  const valid = value && await RAVE_ZK.verify(value).catch(() => false);
  setGate(valid ? value : null);
  if (value && !valid) note("zkNote", "We couldn’t confirm your previous purchase. Please verify a new sample order.", true);
  if (!valid && !$("compose").hidden) screen("zkCard");
}

async function authorised() {
  const current = await stored();
  if (gate && current?.commitment === gate.commitment && await RAVE_ZK.verify(current).catch(() => false)) return true;
  await restore(current);
  return false;
}

async function resetGate() {
  if (busy) return;
  writingIntent = false;
  await chrome.storage.local.remove(purchaseKey());
  setGate(null);
  screen("zkCard");
}

$("verifyForm").onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const button = $("proveBtn");
  button.disabled = $("orderInput").disabled = $("newOrder").disabled = true;
  button.classList.add("busy");
  button.querySelector("span").textContent = "Checking your order privately…";
  note("zkNote", "");
  try {
    const order = $("orderInput").value.trim();
    const bundle = await RAVE_ZK.prove(order);
    button.querySelector("span").textContent = "Checking for a purchase badge…";
    const chain = await RAVE_ZK.verifyOnChain(bundle);
    const verified = {...bundle, ...chain, verified: true, verifiedAt: Date.now()};
    const keys = order === page?.receipt ? page.items.map(RAVE_ZK.storageKey) : [purchaseKey()];
    await chrome.storage.local.set(Object.fromEntries(keys.map(key => [key, verified])));
    setGate(verified);
    screen("zkCard");
    if (chain.onChain && page?.demo) api("/verify", {txHash: chain.txHash}).catch(() => {});
    if (writingIntent && page?.demo && !page.posted) {
      writingIntent = false;
      compose();
    }
  } catch (err) {
    note("zkNote", /^(Order |All demo wallets)/.test(err.message) ? err.message :
      "We couldn’t finish verification. Check that the demo is running and try again.", true);
  } finally {
    busy = false;
    button.disabled = $("orderInput").disabled = $("newOrder").disabled = false;
    button.classList.remove("busy");
    button.querySelector("span").textContent = "Verify purchase privately";
  }
};

const reasonNames = {CLUSTER: "Repeated review text", BURST: "Posting burst", PROMO_CTA: "Promotional language",
  EXTREME_SHORT: "Brief five- or one-star reviews", MISMATCH: "Rating and wording disagree"};
const signals = {Trusted: "#088b5d", Caution: "#ce7905", Suspicious: "#df3450"};
function renderResult(scan) {
  const {summary: s, reasons, product} = scan;
  const signal = signals[s.verdict];
  const mine = scan.reviews.find(r => r.mine);
  $("dashboard").href = RAVE_SCANS.url(scan);
  $("mode").innerHTML = "<i></i>Analysed on device";
  $("result").innerHTML = `
    ${mine ? `<div class="mine" style="color:${signals[mine.verdict]}">Your review · ${mine.trust_score < 75
      ? `${mine.verdict} — ${esc(topReason(mine))}` : "No suspicious patterns found"}</div>` : ""}
    <div class="scorebox" style="--value:${Number(s.trustScore)};--signal:${signal}">
      <div class="gauge"><div><strong class="score">${Number(s.trustScore)}</strong>/100</div></div>
      <div><h1>${esc(product.title)}</h1><span class="pill">${esc(s.verdict)}</span>
      <div class="count">${Number(s.suspiciousCount)} of ${Number(s.totalReviews)} reviews suspicious</div></div>
    </div>
    <div class="risks">${[["NLP risk", s.nlpRisk], ["Graph risk", s.graphRisk]].map(([k, v]) =>
      `<div>${k}<b>${Math.round(v*100)}%</b><span class="track"><i style="width:${Math.round(v*100)}%"></i></span></div>`).join("")}</div>
    ${reasons.map(r => `<button class="reason" data-source="${esc(r.citation)}">
      <span class="rt">${esc(reasonNames[r.code] || r.label)}${r.occurrences > 1 ? ` · ${Number(r.occurrences)}×` : ""}
      <span class="rc">[${esc(r.citation)}]</span></span><span class="re">${esc(r.evidence)}</span></button>`).join("")}
    <div class="result-actions"><button class="plain" id="jump">${scan.reviews.some(r => r.trust_score < 75) ? "View highlighted reviews" : "View reviews"} ${icon("arrow-right")}</button>
    <button class="plain" id="clearScan">Clear scan</button></div>`;
  $("jump").onclick = () => send("RAVE_SHOW");
  $("clearScan").onclick = async () => {
    await send("RAVE_CLEAR");
    resetResult();
  };
  $("analyseBtn").querySelector("span").textContent = "Analyse again";
}

function topReason(review) {
  const top = review.all_flags.reduce((a, b) => a.weight >= b.weight ? a : b);
  return `${reasonNames[top.code] || top.label}: ${top.evidence}`;
}

async function analyse() {
  if (!page || busy) return;
  busy = true;
  $("analyseBtn").disabled = $("writeBtn").disabled = true;
  $("result").innerHTML = '<p>Reading public reviews…</p>';
  try {
    const payload = await send("RAVE_EXTRACT");
    if (!payload?.reviews?.length) throw new Error("No public reviews here. Open a product in the demo store.");
    const result = await RAVE_PIPELINE.run(payload.product, payload.reviews);
    const scan = await RAVE_SCANS.save(result, payload.demo);
    const reviews = result.reviews.map(r => {
      if (r.trust_score >= 75 || !r.all_flags.length) return null;
      return {suspicious: r.trust_score < 50, reason: topReason(r)};
    });
    const response = await send("RAVE_HIGHLIGHT", {result: {
      productId: result.product.id, scanId: scan.scanId, reviews,
    }});
    if (response?.error) throw new Error(response.error);
    renderResult(scan);
    await chrome.action.setBadgeText({text: String(result.summary.trustScore), tabId});

    // Only the local demo store participates in the diagram's API/SQLite flow.
    // A regular store never sends reviews to a server.
    if (payload.demo) {
      try {
        const publicReviews = result.reviews.map(({author, rating, timestamp, text, reviewerHash, verifiedPurchase}) =>
          ({author, rating, timestamp, text, reviewerId: reviewerHash, verifiedPurchase}));
        const {analysisId} = await api("/extract", {product: payload.product, reviews: publicReviews});
        const saved = await api(`/results?id=${analysisId}`);
        if (saved.summary.trustScore === result.summary.trustScore && saved.product.id === result.product.id) {
          await RAVE_SCANS.attachEvidence(scan.scanId, analysisId, saved.explanation);
        }
      } catch { /* Local NLP, graph and evidence are already available. */ }
    }
  } catch (err) {
    $("result").innerHTML = `<p>${esc(err.message)} Reload the store and try again.</p>`;
  } finally {
    busy = false;
    $("analyseBtn").disabled = $("writeBtn").disabled = false;
  }
}
$("analyseBtn").onclick = analyse;

function selectRating(n) {
  rating = n;
  $("rating").querySelectorAll("button").forEach((btn, i) => {
    btn.classList.toggle("lit", i < n);
    btn.setAttribute("aria-pressed", String(i + 1 === n));
  });
}
function compose() {
  if (!page?.demo || page.posted) return;
  if (!gate) {
    writingIntent = true;
    screen("zkCard");
    note("zkNote", "Verify a purchase to post. Anyone can analyse reviews.");
    return;
  }
  writingIntent = false;
  writingFor = page.product.id;
  $("writingFor").textContent = page.product.title;
  $("reviewText").value = "";
  note("postNote", "");
  selectRating(5);
  screen("compose");
}
$("rating").innerHTML = [1,2,3,4,5].map(n => `<button type="button" aria-label="${n} stars">${icon("star")}</button>`).join("");
[...$("rating").children].forEach((btn, i) => btn.onclick = () => selectRating(i+1));
$("compose").onsubmit = async event => {
  event.preventDefault();
  if (busy || !gate) return;
  const text = $("reviewText").value.trim();
  if (text.length < 10) return note("postNote", "Write at least 10 characters.", true);
  busy = $("postReview").disabled = true;
  try {
    if (!await authorised()) return;
    const res = await send("RAVE_POST", {text, rating, productId: writingFor});
    if (res.error) return note("postNote", res.error, true);
  } catch {
    return note("postNote", "Couldn’t post. Reopen RAVE on the product page and try again.", true);
  } finally {
    busy = false;
    $("postReview").disabled = !gate;
  }
  page.posted = true;
  resetResult();
  screen("analysisCard");
  await analyse();
};

function explain(html) {
  $("dialogBody").innerHTML = html;
  document.querySelector("dialog").showModal();
}
$("privacyHelp").onclick = () => explain(`<h1>Like showing a covered receipt</h1>
  <div class="privacy-example">${icon("lock-keyhole")}Order •••••••• ${icon("arrow-right")} ${icon("badge-check")} Verified</div>
  <p>Reading and analysing reviews is open to everyone. A purchase proof is only needed to <b>post a review</b>.</p>
  <p>Your browser checks the sample order and creates a digital proof. Your order number stays on this device.</p>
  <p>The badge service can check the proof and spot a reused order without seeing the number. This is called a <b>zero-knowledge proof (ZK)</b>.</p>
  <p>This demo uses sample orders. No payment or account is needed.</p>`);
$("proofInfo").onclick = () => {
  if (!gate) return;
  const rows = [["Groth16 proof", `Valid · ${gate.localMs} ms`], ["Commitment", short(gate.commitment)],
    ["Nullifier", short(gate.nullifier)]];
  if (gate.onChain) rows.push(["On-chain badge", `#${gate.tokenId} · Block ${gate.blockNumber}`],
    ["Transaction", short(gate.txHash)]);
  explain(`<h1>Proof details</h1>
    <p>Your browser verified a zero-knowledge proof without sending your order number.</p>
    <div id="zkDetails">${rows.map(([k,v]) => `<div class="kv">${k}<b>${esc(v)}</b></div>`).join("")}</div>
    <p>The commitment hides the order details. The nullifier lets the badge service spot repeat claims.</p>`);
};
$("about").onclick = () => explain(`<h1>How it works</h1>
  <p><b>1 · Analyse freely.</b> Scan public reviews before buying for copied text, sales pitches and unusual posting patterns. Select a reason to see the evidence.</p>
  <p><b>2 · Verify a purchase.</b> Use the sample order or open RAVE with an Orbit receipt on screen. Your order number stays on this device. This unlocks posting a verified review.</p>
  <p><b>3 · Dashboard.</b> Compare your last three listings. Only Orbit’s public reviews sync to the local demo service.</p>
  <a href="${server}/" target="_blank" rel="noopener">Open demo store ${icon("arrow-up-right")}</a>`);
$("dismiss").onclick = () => document.querySelector("dialog").close();
$("result").onclick = e => {
  const item = RAVE_KB.find(k => k.id === e.target.closest("[data-source]")?.dataset.source);
  if (item) explain(`<small>${item.id}</small><h1>${esc(item.title)}</h1><p>${esc(item.text)}</p><small>${esc(item.source)}</small>`);
};
$("close").onclick = () => window.close();
$("reset").onclick = resetGate;
$("newOrder").onclick = () => { fillOrder(); note("zkNote", ""); };
$("zkTab").onclick = $("gatePill").onclick = () => screen("zkCard");
$("analysisTab").onclick = $("toAnalysis").onclick = $("cancelWrite").onclick = () => {
  writingIntent = false;
  screen("analysisCard");
};
$("dashboardTab").onclick = () => { writingIntent = false; showDashboard(); };
$("writeBtn").onclick = compose;

async function init() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  tabId = tab?.id;
  if (tabId && /^https?:/.test(tab.url)) {
    try {
      await chrome.scripting.executeScript({target: {tabId}, files: ["content.js"]});
      page = await send("RAVE_PRODUCT");
    } catch { /* Browser-restricted tabs can still open the dashboard. */ }
  }
  resetResult();
  if (page?.scanId) {
    const scan = (await RAVE_SCANS.list()).find(s => s.scanId === page.scanId);
    if (scan) renderResult(scan);
  }
  await restore(await stored());
  screen("analysisCard");
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[purchaseKey()];
    if (area === "local" && change && !busy) restore(change.newValue);
  });
}
init().catch(() => {
  resetResult();
  setGate(null);
  screen("analysisCard");
  note("zkNote", "Couldn’t load your saved purchase. Reopen RAVE or verify a new sample.", true);
});
