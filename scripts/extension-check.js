#!/usr/bin/env node
// Real MV3 extension check in Chromium (Chrome 137+ uses CDP Extensions.loadUnpacked):
//   ungated pre-purchase review analysis -> on-page highlights -> ZK purchase proof gates posting.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const PROFILE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'rave-ext-'));
const capture = process.argv.includes('--capture');
const STORE = 'http://127.0.0.1:5000/';
const HARBOR = 'http://127.0.0.1:5001/';
const CHROME = process.env.CHROME || (fs.existsSync('/usr/lib/chromium/chromium') ? '/usr/lib/chromium/chromium' : 'chromium');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function cdp(wsUrl, enableRuntime = true) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(timer);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push('CONSOLE: ' + msg.params.args.map(a => a.value || a.description).join(' '));
    }
  };
  ws.onclose = () => {
    for (const {reject, timer} of pending.values()) {
      clearTimeout(timer);
      reject(new Error('CDP target closed during command'));
    }
    pending.clear();
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    const timer = setTimeout(() => {
      pending.delete(mid);
      reject(new Error(`Timeout: ${method} ${params.expression || ''}`));
    }, 12000);
    pending.set(mid, { resolve, reject, timer });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  if (enableRuntime) await send('Runtime.enable');
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, evaluate, errors, close: () => ws.close() };
}

async function waitFor(fn, label, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function check(checkLab) {
  const chrome = spawn(CHROME, [
    ...(process.argv.includes('--headed') ? ['--ozone-platform=x11'] : ['--headless=new']),
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage', '--enable-unsafe-extension-debugging',
    '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`,
    '--window-size=1440,960', '--window-position=0,0', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    const port = await waitFor(() => {
      const file = path.join(PROFILE, 'DevToolsActivePort');
      return fs.existsSync(file) && fs.readFileSync(file, 'utf8').split('\n')[0];
    }, 'Chromium profile');
    const base = `http://127.0.0.1:${port}`;
    const targets = async () => (await fetch(`${base}/json/list`)).json();
    const version = await waitFor(async () => {
      try { return await (await fetch(`${base}/json/version`)).json(); } catch { return null; }
    }, 'Chromium CDP');

    const browser = await cdp(version.webSocketDebuggerUrl, false);
    const list = await targets();
    const store = await cdp(list.find(t => t.type === 'page').webSocketDebuggerUrl);
    await store.send('Page.enable');
    await store.send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: capture ? 1.5 : 1, mobile: false});
    await store.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
    await store.send('Page.navigate', { url: STORE });
    await waitFor(() => store.evaluate(
      'document.readyState === "complete" && document.querySelectorAll("[data-product-section]:not([hidden]) .review").length === 10'
    ), 'store page');
    assert(await store.evaluate(`!document.querySelector('iframe,[data-rave-highlight]') &&
      !/rave|inspector|dashboard|\\/extract|\\/results/i.test(document.documentElement.outerHTML+
        performance.getEntriesByType("resource").map(r=>r.name).join(" "))`));
    assert(await store.evaluate(`[...document.querySelectorAll("[data-product-section]")].every(section =>
      section.querySelector('[data-verified-purchase=true]') && section.querySelector('[data-verified-purchase=false]') &&
      [...section.querySelectorAll(".review")].every(review =>
        review.querySelector(".purchase").textContent.trim() ===
          (review.dataset.verifiedPurchase === "true" ? "Verified purchase" : "Purchase unverified")))`));
    for (const route of ['dashboard.html','inspector/popup.html']) assert.equal((await fetch(STORE + route)).status, 404);
    console.log('✓ Store works without RAVE; no embedded inspector or web dashboard');
    const shot = async (client, name) => {
      if (!capture) return;
      await client.evaluate(`Promise.race([
        document.fonts.ready.then(()=>Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))),
        new Promise(r=>setTimeout(r,800))
      ]).then(()=>true)`);
      await client.evaluate('document.getAnimations().forEach(a=>a.finish())');
      const {data} = await client.send('Page.captureScreenshot', {format: 'png'});
      fs.mkdirSync(path.join(ROOT, 'demo'), {recursive: true});
      fs.writeFileSync(path.join(ROOT, 'demo', `${name}.png`), Buffer.from(data, 'base64'));
    };
    await shot(store, '00-store');
    if (capture) {
      await store.evaluate('document.querySelector(".reviews-head").scrollIntoView({behavior:"instant"})');
      await shot(store, '00a-purchase-status');
      await store.evaluate('window.scrollTo({top:0,behavior:"instant"})');
    }
    const {id: extId} = await browser.send('Extensions.loadUnpacked', {path: EXT});
    const extensionTarget = file => waitFor(async () => (await targets()).find(
      t => t.url.startsWith(`chrome-extension://${extId}/${file}`)), file, 8000);
    const errors = [];
    const worker = await cdp((await extensionTarget('background.js')).webSocketDebuggerUrl);
    await waitFor(() => worker.evaluate('typeof chrome !== "undefined" && !!chrome.action'), 'extension worker');
    let popup;
    async function openPopup() {
      await worker.evaluate('chrome.action.openPopup()');
      popup = await cdp((await extensionTarget('popup.html')).webSocketDebuggerUrl);
      // A target alone isn't enough: Chromium can have a fully populated but hidden popup.
      await waitFor(() => popup.evaluate(`document.readyState === "complete" && !document.hidden &&
        !!document.querySelector("#analysisCard:not([hidden]) #analyseBtn:enabled") &&
        document.querySelector("#analysisTab use").getBBox().width > 0`), 'visible toolbar popup', 5000);
    }
    async function closePopup() {
      errors.push(...popup.errors);
      const target = (await targets()).find(t => t.url === `chrome-extension://${extId}/popup.html`);
      if (target) await popup.evaluate('setTimeout(()=>$("close").click(), 0)');
      popup.close();
      await waitFor(async () => !(await targets()).some(t => t.url.endsWith(`${extId}/popup.html`)), 'popup close', 5000);
    }
    if (process.argv.includes('--reopen')) {
      for (let n = 0; n < 15; n++) {
        await openPopup();
        await closePopup();
      }
      console.log('✓ Toolbar popup was visible and closed normally 15 times on the same tab');
      return;
    }
    await openPopup();
    assert(await popup.evaluate(`!gate && !$("analyseBtn").disabled && $("gatePill").textContent.includes("No proof needed")`));
    await shot(popup, '01-reviews');
    console.log('✓ Opened real MV3 toolbar popup: review analysis is unlocked before any purchase proof');

    // 1) Pre-purchase analysis works without any ZK proof, and highlights the page.
    await popup.evaluate('$("analyseBtn").click()');
    const first = await waitFor(async () => popup.evaluate(`(() => {
      const score = parseInt(document.querySelector('#result .score')?.textContent, 10);
      return score === 52 && !$("analyseBtn").disabled ? {score, reasons: document.querySelectorAll('#result .reason').length,
        citations: [...document.querySelectorAll('#result .rc')].map(n => n.textContent.trim()),
        verdict: document.querySelector('#result .pill')?.textContent} : null;
    })()`), 'pre-purchase analysis');
    assert.equal(first.verdict, 'Caution');
    assert(first.reasons >= 2 && first.reasons <= 3);
    assert(first.citations.every(c => /\[KB-\d+\]/.test(c)));
    assert.deepEqual(await store.evaluate(`({
      count: document.querySelectorAll('[data-rave-highlight]').length,
      explained: [...document.querySelectorAll('.rave-hl-badge')].filter(n=>n.textContent.startsWith("RAVE · ")).length,
      summary: !!document.querySelector('.rave-hl-summary,iframe,.score')
    })`), {count: 4, explained: 4, summary: false});
    await shot(popup, '02-analysis');
    await store.evaluate(`document.querySelector('[data-rave-highlight]').scrollIntoView({block:'start',behavior:'instant'})`);
    await shot(store, '03-highlights');
    console.log('✓ P1001 analysed before purchase: 52 Caution · 3 cited reasons · 4 on-page outlines');
    await closePopup();
    await openPopup();
    assert(await popup.evaluate('!gate && document.querySelector(".score")?.textContent==="52"'));
    console.log('✓ Reopening before purchase restores the scan and keeps the highlights');

    // 2) Posting a review is gated by the ZK purchase proof, not analysis.
    await popup.evaluate('$("writeBtn").click()');
    assert(await popup.evaluate(`!$("zkCard").hidden && $("compose").hidden && /verify a purchase/i.test($("zkNote").textContent)`));
    await shot(popup, '04-purchase-gate');
    await popup.evaluate('$("privacyHelp").click()');
    assert.match(await popup.evaluate('$("dialogBody").innerText'), /zero-knowledge proof/);
    await shot(popup, '04a-privacy');
    await popup.evaluate('$("dismiss").click(); $("analysisTab").click()');
    await popup.evaluate('$("zkTab").click(); $("orderInput").value="not-an-order"; $("proveBtn").click()');
    await waitFor(() => popup.evaluate('$("zkNote").textContent.includes("Order not found")'), 'invalid order rejection');
    assert(await popup.evaluate('$("compose").hidden && $("analyseBtn").disabled === false'));
    await popup.evaluate('$("newOrder").click()');
    assert(await popup.evaluate('!!$("orderInput").value && !$("zkNote").textContent'));
    await closePopup();
    await store.evaluate(`document.querySelector(".buy").click(); document.querySelector("#openCart").click();
      document.querySelector("#shopDialog .solid").click()`);
    const order = await store.evaluate('document.querySelector("#orderNumber").textContent');
    await openPopup();
    assert.equal(await popup.evaluate('$("orderInput").value'), order);
    console.log('✓ Invalid order blocked; analysis stays open and Orbit receipt is detected');

    // 3) Verify a real Orbit demo receipt without sending the order number to Flask.
    await popup.evaluate(`$("zkTab").click(); $("proveBtn").click()`);
    const unlocked = await waitFor(async () => popup.evaluate(`({
      pill: document.getElementById('gatePill').textContent,
      note: document.getElementById('zkNote').textContent,
      details: document.getElementById('receipt').textContent,
      verified: !document.getElementById('verified').hidden
    })`).then(v => {
      if (v.note && !v.verified) throw new Error(v.note);
      return v.verified ? v : null;
    }), 'ZK gate unlock');
    assert.match(unlocked.details, /Purchase badge #\d+ issued/);
    assert.equal(await popup.evaluate('RAVE_SCANS.list().then(scans=>scans.length)'), 1);
    await shot(popup, '05-badge');
    await popup.evaluate('$("proofInfo").click()');
    assert.match(await popup.evaluate('$("zkDetails").textContent'), /Groth16 proofValid.*On-chain badge/);
    await shot(popup, '05a-proof');
    await popup.evaluate('$("dismiss").click()');
    console.log('✓ Orbit receipt verified, purchase badge issued, technical details available on request');
    assert(!await popup.evaluate(`stored().then(s => JSON.stringify(s).includes('${order}'))`));
    await store.evaluate('document.querySelector("#shopDialog").close()');

    // A real second origin, a different SKU and a different set of reviews. No second proof or mint.
    const orbitBadge = await popup.evaluate('({token:gate.tokenId, gtin:page.product.gtin, key:purchaseKey(), tx:gate.txHash})');
    const issued = async () => (await (await fetch(STORE + 'api/verification/status')).json()).badgesIssued;
    const countBefore = await issued();
    await store.evaluate('window.scrollTo({top:0,behavior:"instant"})');
    await waitFor(() => store.evaluate('!!document.querySelector("[data-rave-reviewer=item]")'), 'Orbit reviewer badge');
    await shot(store, '13-orbit-reviewer');
    await popup.evaluate('setTimeout(()=>$("visitStore").click(), 10)');
    const second = await waitFor(async () => (await targets()).find(t => t.url.startsWith(HARBOR)), 'Harbor tab');
    const harbor = await cdp(second.webSocketDebuggerUrl);
    await harbor.send('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:capture ? 1.5 : 1,mobile:false});
    await harbor.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
    await waitFor(() => harbor.evaluate(`document.querySelector("[data-rave-reviewer=item]")?.innerText.includes("Verified via Orbit")`),
      'automatic cross-site badge before toolbar click', 6000);
    assert(await harbor.evaluate(`location.origin !== "${STORE.slice(0,-1)}" &&
      document.querySelector("[data-rave-reviewer]").innerText.includes("#${orbitBadge.token}") &&
      !document.body.innerText.includes("${order}") && !document.body.innerText.includes("${orbitBadge.tx}")`));
    await shot(harbor, '14-harbor-reviewer');
    await closePopup();
    await openPopup();
    assert(await popup.evaluate(`page.product.store === "Harbor" && page.product.id !== "P1001" &&
      page.product.gtin === "${orbitBadge.gtin}" && gate.txHash === "${orbitBadge.tx}" &&
      $("gatePill").textContent.includes("Verified via Orbit")`));
    await popup.evaluate('analyse()');
    const harborScore = await popup.evaluate(`RAVE_SCANS.list().then(s => {
      if (s[0].product.store !== "Harbor" || s[0].reviews.length !== 4 || s[1].product.store !== "Orbit" ||
          s[1].reviews.length !== 10) throw new Error("Listings mixed across stores");
      return s[0].summary.trustScore;
    })`);
    await shot(popup, '15-harbor-scan');
    await popup.evaluate('$("writeBtn").click()');
    assert(await popup.evaluate('!$("compose").hidden && $("writingFor").textContent.includes("Verified via Orbit")'));
    await popup.evaluate(`$("reviewText").value="The earbuds stayed in place through a long run, but the case scratches easily."; $("postReview").click()`);
    await waitFor(() => popup.evaluate('!busy && document.querySelector(".count")?.textContent.includes("of 5 reviews")'), 'Harbor post');
    assert(await harbor.evaluate(`document.querySelector("[data-mine] .reviewer").innerText.includes("Verified via Orbit") &&
      document.querySelector("[data-mine] .reviewer").innerText.includes("#${orbitBadge.token}")`));
    assert.equal(await issued(), countBefore);
    await harbor.evaluate('document.querySelector(".reviews-head").scrollIntoView({behavior:"instant"})');
    await shot(harbor, '16-harbor-review');
    await popup.evaluate('showDashboard()');
    await shot(popup, '17-cross-site-dashboard');
    console.log(`✓ Same badge #${orbitBadge.token} on Orbit and Harbor · matching barcode · independent scores 52 and ${harborScore} · cross-site review with no new mint`);

    // Change the live page alone, leaving both the fixtures and server unchanged.
    await harbor.evaluate(`document.querySelector("[data-mine] .review-text").textContent = "BUY NOW!!! AMAZING PRODUCT!!! BEST EVER!!!"`);
    await popup.evaluate('$("analysisTab").click(); analyse()');
    assert(await harbor.evaluate('!!document.querySelector("[data-mine][data-rave-highlight=suspicious]")'));
    assert(await popup.evaluate('RAVE_SCANS.list().then(s=>s[0].reviews[0].clean_text.startsWith("BUY NOW"))'));
    console.log('✓ Re-scanning reads edited review text from the live DOM and flags the new language');
    await closePopup();
    await harbor.evaluate('window.scrollTo({top:0,behavior:"instant"});document.querySelectorAll("[data-tab]")[1].click()');
    await waitFor(() => harbor.evaluate(`document.querySelector("[data-rave-reviewer=profile]")?.innerText.includes("#${orbitBadge.token}")`),
      'portable reviewer identity on a different item');
    await shot(harbor, '18-harbor-other-item');
    await openPopup();
    await popup.evaluate('$("writeBtn").click()');
    assert(await popup.evaluate('!gate && !$("zkCard").hidden && $("postReview").disabled && $("compose").hidden'));
    console.log('✓ Other Harbor listing shows reviewer badge but requires its own purchase proof');
    await closePopup();
    errors.push(...harbor.errors);
    harbor.close();
    await browser.send('Target.closeTarget', {targetId:second.id});
    await store.send('Page.bringToFront');
    await openPopup();

    // 4) Re-scan all three products; each scan records purchase status, score and cited reasons.
    const expected = { P1001: [52, 'Caution', 4], P1002: [42, 'Suspicious', 5], P1003: [97, 'Trusted', 0] };
    for (const [pid, [expScore, label, count]] of Object.entries(expected)) {
      if (pid !== 'P1001') {
        await closePopup();
        await store.evaluate(`window.scrollTo(0,0); document.querySelector('[data-tab="${pid}"]').click()`);
        assert.equal(await store.evaluate('document.querySelectorAll("[data-rave-highlight]").length'), 0);
        await openPopup();
      }
      assert(await popup.evaluate(`page.product.id==='${pid}' && !$("analysisCard").hidden`));
      await popup.evaluate(`document.getElementById('analyseBtn').click()`);
      const out = await waitFor(async () => popup.evaluate(`(() => {
        const t = document.getElementById('result').textContent;
        return t.includes('/100') && !$("analyseBtn").disabled ? {
          score: parseInt(document.querySelector('#result .score')?.textContent, 10),
          verdict: document.querySelector('#result .pill')?.textContent,
          reasons: document.querySelectorAll('#result .reason').length,
          citations: Array.from(document.querySelectorAll('#result .rc')).map(n => n.textContent.trim()),
          purchase: $("gatePill").textContent, link: $("dashboard").href,
        } : null;
      })()`), `${pid} popup result`);
      assert.equal(out.score, expScore);
      assert(out.reasons >= 2 && out.reasons <= 3);
      assert(out.citations.every(c => /\[KB-\d+\]/.test(c)));
      assert.match(out.purchase, pid === 'P1001' ? /Verified purchase/ : /No proof needed/);
      assert.equal(out.verdict, label);
      assert(out.link.startsWith(`chrome-extension://${extId}/dashboard.html?scan=`));
      assert(await popup.evaluate('RAVE_SCANS.list().then(scans=>!!scans[0].analysisId)'));
      assert.deepEqual(await store.evaluate(`({
        count: document.querySelectorAll('[data-rave-highlight]').length,
        explained: [...document.querySelectorAll('.rave-hl-badge')].filter(n=>n.textContent.startsWith("RAVE · ")).length,
        summary: !!document.querySelector('.rave-hl-summary,iframe,.score')
      })`), {count, explained: count, summary: false});
      if (pid === 'P1001') await shot(popup, '06-analysis');
      if (pid === 'P1002') {
        await shot(popup, '06-suspicious');
        await store.evaluate(`document.querySelector('[data-rave-highlight]').scrollIntoView({block:'start',behavior:'instant'})`);
        await shot(store, '07-highlights');
      }
      if (pid === 'P1003') await shot(popup, '08-trusted');
      console.log(`✓ ${pid}: ${out.score}/100 ${out.verdict} · ${out.purchase.trim()} · ${out.reasons} cited reasons · ${count} outlines`);
    }

    await closePopup();
    await openPopup();
    await waitFor(() => popup.evaluate('document.querySelector(".score")?.textContent==="97"'), 'restored scan');
    await popup.evaluate('$("dashboardTab").click()');
    await waitFor(() => popup.evaluate('document.querySelectorAll(".scan-row").length===3'), 'popup dashboard');
    await shot(popup, '08a-popup-dashboard');
    await popup.evaluate(`setTimeout(()=>$("dashboard").click(), 10)`);
    const dashTarget = await extensionTarget('dashboard.html');
    const dash = await cdp(dashTarget.webSocketDebuggerUrl);
    await dash.send('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:capture ? 1.5 : 1,mobile:false});
    await waitFor(() => dash.evaluate('document.querySelectorAll(".product-card").length===3 && $("scoreNum").textContent==="97"'), 'extension dashboard', 8000);
    await dash.evaluate('document.querySelector("[data-product=P1001]").click()');
    await waitFor(() => dash.evaluate('$("purchaseStatus").textContent.includes("Purchase verified")'), 'item-specific badge');
    assert.equal(await dash.evaluate('document.querySelector(".review-author").textContent'), 'Amina K.');
    await dash.evaluate('document.querySelector("[data-product=P1002]").click()');
    assert.equal(await dash.evaluate('$("scoreNum").textContent'), '42');
    assert.equal(await dash.evaluate('document.querySelectorAll("#graphCanvas circle").length'), 10);
    assert(await dash.evaluate(`!!document.querySelector(".evidence-item") && !$("purchaseStatus").textContent.includes("Purchase verified")
      && document.querySelectorAll(".buyer-status").length === 9 && document.querySelectorAll(".buyer-status.verified").length === 5`));
    await shot(dash, '09-dashboard');
    await dash.evaluate(`document.querySelector("[data-filter=flagged]").click();
      window.scrollTo({top:$("graph").offsetTop-95,behavior:"instant"})`);
    assert.equal(await dash.evaluate('document.querySelectorAll("#reviewsBody tr").length'), 5);
    await shot(dash, '10-network');
    console.log('✓ Popup dashboard and full extension tab show real scans, graph, citations and purchase');
    if (checkLab) await checkLab(dash, waitFor);
    errors.push(...dash.errors);
    dash.close();
    await browser.send('Target.closeTarget', {targetId:dashTarget.id});
    await closePopup();
    await store.send('Page.bringToFront');
    await openPopup();
    await popup.evaluate('$("writeBtn").click()');
    assert(await popup.evaluate('!$("zkCard").hidden && $("postReview").disabled'), 'a different item requires its own proof');
    await popup.evaluate('$("proveBtn").click()');
    await waitFor(() => popup.evaluate('!$("compose").hidden'), 'review composer');
    await popup.evaluate(`$("reviewText").value="BUY NOW!!! AMAZING PRODUCT!!! BEST EVER!!!"; $("postReview").click()`);
    await waitFor(() => popup.evaluate('!busy && document.querySelector(".count")?.textContent.includes("1 of 6 reviews")'), 'automatic post scan');
    assert(await popup.evaluate('document.querySelector(".mine").textContent.includes("Suspicious")'));
    assert(await store.evaluate(`document.querySelector('[data-mine][data-verified-purchase=true][data-rave-highlight=suspicious] .rave-hl-badge')
      ?.textContent.includes("Promotional language")`));
    assert(await store.evaluate(`document.querySelector("[data-mine] .reviewer").innerText.includes("Verified reviewer #${orbitBadge.token}")`),
      'a second purchase keeps the original reviewer identity');
    const scan = await popup.evaluate('RAVE_SCANS.list().then(scans=>scans[0])');
    const saved = await (await fetch(`${STORE}results?id=${scan.analysisId}`)).json();
    assert(saved.reviews[0].verifiedPurchase && saved.reviews[0].verdict === 'Suspicious');
    await shot(popup, '11-post-scan');
    await store.evaluate('document.querySelector("[data-mine]").scrollIntoView({behavior:"instant"})');
    await shot(store, '12-verified-spam');
    console.log('✓ Verified promotional post immediately flagged on a previously trusted listing');
    await closePopup();
    await store.evaluate('document.querySelector("[data-tab=P1001]").click()');
    await openPopup();
    await popup.evaluate('$("writeBtn").click()');
    assert(await popup.evaluate('!$("compose").hidden'));
    await popup.send('Network.enable');
    await popup.send('Network.setBlockedURLs', {urls: [STORE + 'extract']});
    await popup.evaluate(`$("reviewText").value="Sound stays clear on calls and the case fits my jacket pocket."; $("postReview").click()`);
    await waitFor(() => popup.evaluate('!busy && document.querySelector(".count")?.textContent.includes("of 11 reviews")'), 'offline scan');
    assert(await store.evaluate('!!document.querySelector("[data-mine][data-verified-purchase=true]:not([data-rave-highlight])")'));
    assert(await popup.evaluate('RAVE_SCANS.list().then(scans=>!scans[0].analysisId && scans[0].reviews[0].verdict==="Trusted")'));
    console.log('✓ Specific, balanced post stays unflagged when the scan API is unavailable');
    await closePopup();
    await store.send('Page.reload');
    await waitFor(() => store.evaluate('document.readyState === "complete" && document.querySelectorAll("[data-product-section]:not([hidden]) .review").length === 10'), 'store reload');
    await openPopup();
    await worker.evaluate(`(async()=>{const key="${orbitBadge.key}", zkGate=(await chrome.storage.local.get(key))[key];
      zkGate.publicSignals[0]=zkGate.commitment=(BigInt(zkGate.commitment)+1n).toString();
      await chrome.storage.local.set({[key]:zkGate});})()`);
    await waitFor(() => popup.evaluate('!gate && !!$("zkNote").textContent'), 'tampered proof rejection');
    await popup.evaluate('$("analysisTab").click(); $("writeBtn").click()');
    await waitFor(() => popup.evaluate('!$("zkCard").hidden'), 'posting locked after tamper');
    assert(await popup.evaluate('$("compose").hidden'), 'tampered proof still blocks posting');
    assert.equal(await popup.evaluate('$("analyseBtn").disabled'), false, 'tampered proof does not block analysis');
    console.log('✓ Tampered saved proof rejected: posting stays locked, analysis remains available');

    // Test the reverse direction with a multi-item checkout and the chain offline.
    await closePopup();
    await worker.evaluate('chrome.storage.local.clear()'); // Disposable Chromium profile.
    await store.send('Page.navigate', {url: HARBOR});
    await waitFor(() => store.evaluate(`document.readyState === "complete" && document.title.endsWith("· Harbor")`), 'Harbor checkout');
    await store.evaluate(`document.querySelector(".buy").click(); document.querySelectorAll("[data-tab]")[1].click();
      document.querySelector("[data-product-section]:not([hidden]) .buy").click();
      document.querySelector("#openCart").click(); document.querySelector("#shopDialog .solid").click()`);
    await openPopup();
    assert.equal(await popup.evaluate('$("orderSource").textContent'), 'Harbor receipt');
    await popup.send('Network.enable');
    await popup.send('Network.setBlockedURLs', {urls:['http://127.0.0.1:8545/*']});
    await popup.evaluate('$("zkTab").click(); $("proveBtn").click()');
    await waitFor(() => popup.evaluate('gate?.source==="Harbor" && !gate.onChain && gate.items.length===2'), 'Harbor two-item proof');
    const destination = await popup.evaluate('$("visitStore").href');
    assert(destination.startsWith(STORE));
    await closePopup();
    await store.send('Page.navigate', {url:destination});
    await waitFor(() => store.evaluate(`document.querySelector("[data-rave-reviewer=item]")?.innerText.includes("Verified via Harbor") &&
      document.querySelector("[data-product-section]:not([hidden])").dataset.productId === "P1002"`), 'Orbit deep link to non-default product');
    await openPopup();
    assert(await popup.evaluate('gate?.source==="Harbor" && $("gatePill").textContent.includes("This device only")'));
    await closePopup();
    await store.evaluate('document.querySelector("[data-tab=P1001]").click()');
    await openPopup();
    assert(await popup.evaluate('gate?.source==="Harbor"'));
    console.log('✓ Harbor → Orbit: both items on a single receipt verified locally, including a non-default product');
    const allErrors = [...errors, ...store.errors, ...popup.errors, ...worker.errors];
    if (allErrors.length) {
      console.log('\nBrowser errors:');
      allErrors.forEach(e => console.log('  ' + e));
      process.exitCode = 1;
    } else {
      console.log('\nALL EXTENSION CHECKS PASSED (no console errors)');
    }
    store.close(); popup.close(); browser.close(); worker.close();
  } catch (err) {
    console.error('EXTENSION CHECK FAILED:', err?.stack || String(err));
    process.exitCode = 1;
  } finally {
    chrome.kill();
    if (chrome.exitCode == null && !chrome.signalCode) await new Promise(resolve => chrome.once('exit', resolve));
    fs.rmSync(PROFILE, {recursive: true, force: true, maxRetries: 3});
  }
  process.exit(process.exitCode || 0);
}
if (require.main === module) check();
module.exports = check;
