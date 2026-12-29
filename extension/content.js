// Isolated extension world: on the two local stores, or on a toolbar click elsewhere.
(() => {
  if (globalThis.raveAttached) return;
  globalThis.raveAttached = true;
  const store = RAVE_STORES.name(location.href);
  const demo = !!store && !!document.querySelector("[data-product-section] [itemprop=gtin13]");
  const visibleRoot = () => document.querySelector("[data-product-section]:not([hidden])") || document;
  const clean = s => String(s ?? "").replace(/\s+/g, " ").trim();
  let snapshot = [], scanId, style;
  const marked = new Map();

  function product() {
    const root = visibleRoot();
    const data = root.dataset || root.querySelector("[data-product-id]")?.dataset || {};
    const field = name => {
      const el = root.querySelector(`[itemprop="${name}"]`);
      return clean(el?.content || el?.innerText);
    };
    const gtin = field("gtin13") || field("gtin");
    const photo = root.querySelector(".main-shot")?.src;
    return {
      id: data.productId || field("sku") || gtin || location.pathname,
      gtin: /^\d{13}$/.test(gtin) ? gtin : "",
      store: demo ? store : location.host,
      title: clean(root.querySelector("[data-product-title], h1")?.textContent || field("name") || document.title),
      category: data.productCategory || field("category") || "Imported",
      price: clean(root.querySelector(".price")?.innerText || field("price")),
      image: demo && photo?.startsWith(location.origin + "/assets/") ? photo : "",
    };
  }

  let banner, refreshId = 0;
  async function refreshBadge() {
    if (!demo) return;
    const version = ++refreshId;
    const {gtin} = product();
    const badge = await chrome.runtime.sendMessage({type: "RAVE_BADGE", gtin}).catch(() => null);
    if (version !== refreshId) return;
    banner?.remove();
    if (!badge || !gtin) return;
    banner = document.createElement("aside");
    banner.dataset.raveReviewer = badge.matched ? "item" : "profile";
    banner.style.cssText = "display:flex;align-items:center;gap:9px 16px;flex-wrap:wrap;margin:0 0 26px;" +
      "padding:14px 18px;border:1px solid #ddd6fc;border-radius:12px;background:#f5f3ff;font-size:14px;color:#372775";
    const label = document.createElement("strong");
    label.style.cssText = "display:flex;align-items:center;gap:9px;color:#512dce";
    label.innerHTML = `<svg width="23" height="25" viewBox="0 0 40 44" aria-hidden="true">
      <path d="M20 1 38 8v12c0 10-7 18-18 23C9 38 2 30 2 20V8Z" fill="#6943ef"/>
      <path d="m11 21 6 6 12-13" fill="none" stroke="white" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    label.append(`RAVE · Verified reviewer${badge.tokenId ? ` #${badge.tokenId}` : " · This device"}`);
    const detail = document.createElement("span");
    detail.textContent = badge.matched
      ? `Verified via ${badge.source} · You can review this item on ${store}.`
      : `Badge from ${badge.source} · Verify this item before posting a review.`;
    const link = document.createElement("button");
    link.style.cssText = "margin-left:auto;font-size:13px;color:#512dce";
    link.textContent = "View reviews ↓";
    link.onclick = () => visibleRoot().querySelector(".reviews-head")?.scrollIntoView();
    banner.append(label, detail, link);
    document.querySelector("[data-product-section]").before(banner);
  }

  function clear() {
    scanId = null;
    style?.remove();
    for (const [node, {badge, outline, offset}] of marked) {
      badge.remove();
      node.style.outline = outline;
      node.style.outlineOffset = offset;
      delete node.dataset.raveHighlight;
    }
    marked.clear();
    chrome.runtime.sendMessage({type: "RAVE_CLEAR_BADGE"}).catch(() => {});
  }

  function extract() {
    clear();
    const reviews = [];
    snapshot = [];
    const selector = "[data-review], .review, .review-item, [data-hook=review], [itemprop=review]";
    for (const node of visibleRoot().querySelectorAll(selector)) {
      if (!node.getClientRects().length || node.parentElement?.closest(selector)) continue;
      const body = node.querySelector("[data-review-text],.review-text,.review-body,[data-hook=review-body],[itemprop=reviewBody]") ||
        node.querySelector("p");
      const text = clean((body || node).innerText);
      if (!text) continue;
      const author = clean(node.querySelector(".author,[data-author],.a-profile-name,[itemprop=author]")?.innerText ||
        node.querySelector(".reviewer")?.innerText);
      const stars = node.querySelector(".stars,.rating,[data-rating],[data-hook=review-star-rating],[itemprop=ratingValue]");
      const raw = node.dataset.rating || stars?.dataset.rating || stars?.content || stars?.ariaLabel || stars?.textContent || "";
      const rating = Number(raw.match(/[1-5]/)?.[0]) || (raw.match(/★/g) || []).length || 3;
      reviews.push({reviewerId: node.dataset.reviewer || author || `anon_${reviews.length}`,
        author: author || `Shopper ${reviews.length + 1}`, rating: Math.min(5, rating),
        verifiedPurchase: demo ? node.dataset.verifiedPurchase === "true" : null,
        verifiedVia: demo ? node.dataset.verifiedVia : undefined,
        mine: demo && node.hasAttribute("data-mine"),
        timestamp: node.dataset.timestamp || node.querySelector("time")?.dateTime || "", text: text.slice(0, 6000)});
      snapshot.push(node);
      if (reviews.length === 300) break;
    }
    return {product: product(), reviews, demo};
  }

  function highlight(result) {
    const root = visibleRoot();
    if (product().id !== result.productId || snapshot.length !== result.reviews.length ||
        snapshot.some(node => !root.contains(node))) return {error: "Product changed. Analyse the current listing."};
    scanId = result.scanId;
    if (demo) {
      style = document.createElement("style");
      style.textContent = `.review[data-rave-highlight]{padding:18px;border-radius:13px;margin:15px 2px;
        border-color:transparent;background:#fff7f8}.review[data-rave-highlight=caution]{background:#fffbf2}`;
      document.head.append(style);
    }
    result.reviews.forEach((r, idx) => {
      if (!r) return;
      const node = snapshot[idx], badge = document.createElement("div");
      const danger = r.suspicious;
      marked.set(node, {badge, outline: node.style.outline, offset: node.style.outlineOffset});
      node.dataset.raveHighlight = danger ? "suspicious" : "caution";
      node.style.outline = `2px solid ${danger ? "#f48b9d" : "#eeb358"}`;
      node.style.outlineOffset = "1px";
      badge.className = "rave-hl-badge";
      badge.style.cssText = `margin:12px 0 0;padding:9px 12px;border-radius:8px;font:600 13px/1.55 system-ui;` +
        (danger ? "background:#ffe6eb;color:#a22742" : "background:#fff0c9;color:#925109");
      badge.textContent = `RAVE · ${danger ? "Suspicious" : "Caution"} · ${r.reason}`;
      node.append(badge);
    });
    return {ok: true};
  }

  function showFirst() {
    const first = visibleRoot().querySelector("[data-rave-highlight]") || snapshot[0];
    first?.scrollIntoView({behavior: "smooth", block: "center"});
  }

  function post(msg) {
    const root = visibleRoot();
    if (!demo || !msg.text || product().id !== msg.productId || !msg.gtin || product().gtin !== msg.gtin)
      return {error: "Select your demo product again."};
    if (root.querySelector("[data-mine]")) return {error: "You already reviewed this product in this demo."};
    clear();
    const review = root.querySelector('.review[data-verified-purchase="true"]:has(img.avatar)').cloneNode(true);
    const now = new Date();
    Object.assign(review.dataset, {index: "-1", reviewer: "local-demo", rating: msg.rating, timestamp: now.toISOString(), mine: ""});
    review.querySelector(".avatar").src = "/assets/avatar-4.webp";
    review.querySelector(".author").textContent = "You";
    const purchase = review.querySelector(".purchase");
    review.dataset.verifiedVia = msg.source;
    if (msg.source !== store) purchase.replaceChildren(purchase.querySelector("svg"), `Verified via ${msg.source}`);
    purchase.title = `Your private purchase proof was checked for this item on ${msg.source}.`;
    const identity = document.createElement("span");
    identity.style.cssText = "padding:3px 8px;border-radius:20px;background:#f0ecff;color:#512dce;font-size:11px;font-weight:650";
    identity.textContent = `RAVE · Verified reviewer${msg.tokenId ? ` #${msg.tokenId}` : ""}`;
    purchase.after(identity);
    review.querySelector(".review-text").textContent = msg.text;
    review.querySelector(".stars").ariaLabel = `${msg.rating} out of 5 stars`;
    review.querySelectorAll(".stars span").forEach((el, i) => el.classList.toggle("empty", i >= msg.rating));
    review.querySelector(".helpful").remove();
    review.querySelector("time").textContent = "Just now";
    review.querySelector("time").dateTime = now.toISOString();
    root.querySelector(".reviews").prepend(review);
    const nodes = [...root.querySelectorAll(".review")];
    const average = nodes.reduce((s, r) => s + Number(r.dataset.rating), 0) / nodes.length;
    root.querySelector(".review-count").textContent = `(${nodes.length})`;
    root.querySelector(".rating a").textContent = `${nodes.length} reviews`;
    root.querySelector(".rating b").textContent = average.toFixed(1);
    root.querySelector(".rating .stars").ariaLabel = `${average.toFixed(1)} out of 5 stars`;
    root.querySelectorAll(".rating .stars span").forEach((el, i) => el.classList.toggle("empty", i >= Math.round(average)));
    root.querySelector("select").value = "featured";
    review.scrollIntoView({behavior: "smooth", block: "center"});
    return {ok: true};
  }

  function handle(msg) {
    switch (msg.type) {
      case "RAVE_PRODUCT": {
        const receipt = demo && document.querySelector("#shopDialog[open] #orderNumber");
        const items = receipt?.dataset?.products?.split(" ") || [];
        const current = product();
        return {product: current, demo, scanId, posted: !!visibleRoot().querySelector("[data-mine]"),
          receipt: items.includes(current.gtin) ? receipt.textContent : null, items};
      }
      case "RAVE_EXTRACT": return extract();
      case "RAVE_HIGHLIGHT": return highlight(msg.result);
      case "RAVE_SHOW": showFirst(); return {ok: true};
      case "RAVE_POST": return post(msg);
      case "RAVE_CLEAR": clear(); return {ok: true};
      case "RAVE_REFRESH_BADGE": refreshBadge(); return {ok: true};
    }
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id === chrome.runtime.id) respond(handle(msg));
  });
  if (demo) {
    refreshBadge();
    // Both stores switch products without a page load.
    const observer = new MutationObserver(() => {
      clear();
      snapshot = [];
      refreshBadge();
    });
    document.querySelectorAll("[data-product-section]").forEach(section =>
      observer.observe(section, {attributes: true, attributeFilter: ["hidden"]}));
  }
})();
