// Runs in Chromium's isolated extension world after a toolbar click.
(() => {
  if (globalThis.raveAttached) return;
  globalThis.raveAttached = true;
  const demo = /^http:\/\/(127\.0\.0\.1|localhost):5000$/.test(location.origin)
    && !!document.querySelector("[data-product-section]");
  const visibleRoot = () => document.querySelector("[data-product-section]:not([hidden])") || document;
  const clean = s => String(s ?? "").replace(/\s+/g, " ").trim();
  let snapshot = [], scanId, style;
  const marked = new Map();

  function product() {
    const root = visibleRoot();
    const data = root.dataset || root.querySelector("[data-product-id]")?.dataset || {};
    return {
      id: data.productId || "EXT-DEMO",
      title: clean(root.querySelector("[data-product-title], h1")?.textContent || document.title),
      category: data.productCategory || "Imported",
      price: clean(root.querySelector(".price")?.innerText),
    };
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
    const selector = "[data-review], .review, .review-item, [data-hook=review]";
    for (const node of visibleRoot().querySelectorAll(selector)) {
      if (!node.getClientRects().length || node.parentElement?.closest(selector)) continue;
      const body = node.querySelector("[data-review-text],.review-text,.review-body,[data-hook=review-body],p");
      const text = clean((body || node).innerText);
      if (!text) continue;
      const author = clean(node.querySelector(".author,[data-author],.a-profile-name")?.innerText ||
        node.querySelector(".reviewer")?.innerText);
      const stars = node.querySelector(".stars,.rating,[data-rating],[data-hook=review-star-rating]");
      const raw = node.dataset.rating || stars?.dataset.rating || stars?.ariaLabel || stars?.textContent || "";
      const rating = Number(raw.match(/[1-5]/)?.[0]) || (raw.match(/★/g) || []).length || 3;
      reviews.push({reviewerId: node.dataset.reviewer || author || `anon_${reviews.length}`,
        author: author || `Shopper ${reviews.length + 1}`, rating: Math.min(5, rating),
        verifiedPurchase: demo ? node.dataset.verifiedPurchase === "true" : null,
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
    if (!demo || !msg.text || product().id !== msg.productId) return {error: "Select your demo product again."};
    if (root.querySelector("[data-mine]")) return {error: "You already reviewed this product in this demo."};
    clear();
    const review = root.querySelector('.review[data-verified-purchase="true"]:has(img.avatar)').cloneNode(true);
    const now = new Date();
    Object.assign(review.dataset, {index: "-1", reviewer: "local-demo", rating: msg.rating, timestamp: now.toISOString(), mine: ""});
    review.querySelector(".avatar").src = "/assets/avatar-4.webp";
    review.querySelector(".author").textContent = "You";
    review.querySelector(".purchase").title = "Your private purchase proof was checked for this item.";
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
          receipt: items.includes(current.id) ? receipt.textContent : null, items};
      }
      case "RAVE_EXTRACT": return extract();
      case "RAVE_HIGHLIGHT": return highlight(msg.result);
      case "RAVE_SHOW": showFirst(); return {ok: true};
      case "RAVE_POST": return post(msg);
      case "RAVE_CLEAR": clear(); return {ok: true};
    }
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id === chrome.runtime.id) respond(handle(msg));
  });
  if (demo) {
    // Orbit switches products without a page load. Don't leave flags on a different listing.
    const observer = new MutationObserver(() => {
      clear();
      snapshot = [];
    });
    document.querySelectorAll("[data-product-section]").forEach(section =>
      observer.observe(section, {attributes: true, attributeFilter: ["hidden"]}));
  }
})();
