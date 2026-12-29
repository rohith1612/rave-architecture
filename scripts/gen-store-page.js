#!/usr/bin/env node
// The demo is real HTML: the extension reads the same reviews that shoppers see.
const fs = require("node:fs");
const path = require("node:path");
const orbit = require("../data/sample_reviews.json");
const harbor = require("../data/harbor_reviews.json");
const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const icon = name => `<svg class="icon" aria-hidden="true"><use href="/assets/icons.svg#${name}"/></svg>`;
const details = {
  "2000000000015": {
    nav: "Audio", icon: "headphones", model: "buds", original: 3999,
    colors: {black: ["Midnight Black", "#24252a"], ivory: ["Soft Ivory", "#eaddc9"], clear: ["Smoke Grey", "#b1b7c4"]},
    description: "Immersive sound with active noise cancellation, Bluetooth 5.3 and up to 32 hours of playback.",
    views: ["Earbuds and charging case", "Earbuds", "Open case", "Fit"],
    avatars: [6, 5, 2, 3, -1, -1, -1, -1, 8, 1],
  },
  "2000000000022": {
    nav: "Wearables", icon: "watch", model: "band", original: 2999,
    colors: {graphite: ["Graphite", "#353539"], porcelain: ["Porcelain", "#e4e0d6"], coral: ["Coral", "#ff664f"]},
    description: "Track your sleep, heart rate and workouts with a bright AMOLED display and 8-day battery life.",
    views: ["Smart band", "Display", "Back view"], avatars: [4, 7, -1, -1, -1, -1, 0, 9, 6],
  },
  "2000000000039": {
    nav: "Home & Kitchen", icon: "coffee", model: "kettle", original: 1999,
    colors: {white: ["Cloud White", "#f5f5f1"]},
    description: "A 1.7 L stainless steel kettle with a cool-touch handle, fast boiling and automatic shut-off.",
    views: ["Kettle", "Cordless base", "Handle"], avatars: [2, 1, 8, 7, 0],
  },
};
const price = n => `₹${n.toLocaleString("en-IN")}`;
const stars = rating => `<span class="stars" aria-label="${rating} out of 5 stars">${Array.from({length: 5}, (_, n) =>
  `<span class="${rating < n + 1 ? "empty" : ""}">${icon("star")}</span>`).join("")}</span>`;

function section(p, index, isHarbor) {
  const d = details[p.gtin], [color, [label]] = Object.entries(d.colors)[0];
  const avatars = isHarbor ? [9, 3, 5, 8] : d.avatars;
  const total = p.reviews.length;
  const avg = (p.reviews.reduce((s, r) => s + r.rating, 0) / total).toFixed(1);
  const cost = Number(p.price.replace(/\D/g, ""));
  const src = n => `/assets/${d.model}-${color}-${n}.webp`;
  return `<section data-product-section itemscope itemtype="https://schema.org/Product" data-product-id="${p.id}" data-product-category="${esc(p.category)}"
      data-category="${esc(isHarbor ? p.category : d.nav)}" data-model="${d.model}" data-color="${color}" data-price="${cost}" ${index ? "hidden" : ""}>
    <meta itemprop="gtin13" content="${p.gtin}">
    <meta itemprop="sku" content="${p.id}">
    <div class="hero">
      <div class="gallery">
        <button class="stage" aria-label="Enlarge product image">
          <img class="main-shot" alt="${esc(p.title)}" src="${src(0)}">
          <span class="expand">${icon("maximize-2")}</span>
        </button>
        <div class="thumbnails">${d.views.map((v, n) =>
          `<button data-view="${n}" aria-pressed="${n === 0}" aria-label="${v}"><img alt="" src="${src(n)}"></button>`).join("")}</div>
      </div>
      <div class="info">
        ${isHarbor ? `<div class="collection">Harbor collection &nbsp; / &nbsp; ${esc(p.category)}</div>\n        ` : ""}<h1 data-product-title itemprop="name">${esc(p.title)}</h1>
        <div class="rating">${stars(Math.round(avg))}<b>${avg}</b><span></span>
          <a href="#reviews-${p.id}">${total} reviews</a></div>
        <div class="prices"><strong class="price">${p.price}</strong><del>${price(d.original)}</del>
          <span>${Math.round(100 * (1 - cost / d.original))}% off</span></div>
        <p class="description">${d.description}</p>
        <div class="choice">Colour: <span>${label}</span></div>
        <div class="swatches">${Object.entries(d.colors).map(([key, [name, hex]]) =>
          `<button title="${name}" aria-label="${name}" data-shade="${key}" style="--swatch:${hex}" aria-pressed="${key === color}"></button>`).join("")}</div>
        <div class="buy-row">
          <button class="buy solid">${icon("shopping-bag")} Add to cart</button>
          <button class="heart border" aria-pressed="false" aria-label="Save to favourites">${icon("heart")}</button>
        </div>
        <div class="delivery">${icon("truck")} Free delivery <i></i> 7-day returns</div>
      </div>
    </div>
    <div class="reviews-head" id="reviews-${p.id}">
      <h2>Customer reviews <span class="review-count">(${total})</span></h2>
      <label class="sort">${icon("settings-2")}
        <select aria-label="Sort reviews"><option value="featured">Featured</option><option value="recent">Newest</option>
        <option value="high">Highest rated</option><option value="low">Lowest rated</option></select>${icon("chevron-down")}</label>
    </div>
    <div class="reviews">${p.reviews.map((r, i) => {
      const dt = new Date(r.timestamp).toLocaleDateString("en-US", {day: "numeric", month: "short", year: "numeric"});
      return `
      <article class="review" data-reviewer="${esc(r.reviewerId)}" data-index="${i}" data-verified-purchase="${r.verifiedPurchase}"
          data-rating="${r.rating}" data-timestamp="${esc(r.timestamp)}">
        <div class="byline">
          ${avatars[i] >= 0 ? `<img class="avatar" alt="" src="/assets/avatar-${avatars[i]}.webp">` : `<span class="avatar">${r.author[0].toUpperCase()}</span>`}
          <div>
            <div class="reviewer">
              <strong class="author">${esc(r.author)}</strong>
              <span class="purchase" title="${r.verifiedPurchase ? "Demo order confirmed for this item" : "No confirmed demo order for this item"}">
                ${r.verifiedPurchase ? icon("badge-check") + "Verified purchase" : icon("circle-help") + "Purchase unverified"}
              </span>
            </div>
            ${stars(r.rating)}
          </div>
          <time datetime="${r.timestamp}">${dt}</time>
        </div>
        <p class="review-text">${esc(r.text)}</p>
        <button class="helpful" aria-pressed="false">${icon("thumbs-up")} Helpful <span>(${Math.max(1, 12 - 2 * i)})</span></button>
      </article>`;
    }).join("")}
    </div>
  </section>`;
}

function build(name, products, file) {
  const isHarbor = name === "Harbor";
  const logo = `/assets/${name.toLowerCase()}.svg`;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${name} · Shop</title>
  <meta property="og:site_name" content="${name}">
  <link rel="icon" href="${logo}">
  <link rel="preload" href="/assets/dm-sans.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/store.css">${isHarbor ? '\n  <link rel="stylesheet" href="/harbor.css">' : ""}
  <script src="/store.js" defer></script>
</head>
<body>
  <header><div class="container bar">
    <a class="brand" href="/"><img src="${logo}" width="38" height="38" alt="">${name}</a>
    <nav aria-label="Shop by category">${products.map((p, i) =>
      `<button data-tab="${p.id}" aria-pressed="${!i}">${icon(details[p.gtin].icon)}${esc(isHarbor ? p.category : details[p.gtin].nav)}</button>`).join("")}</nav>
    <div class="tools">
      <button id="openSearch" aria-label="Search products">${icon("search")}</button>
      <button id="openFavourites" aria-label="Favourites">${icon("heart")}</button>
      <button id="openCart" aria-label="Shopping cart">${icon("shopping-bag")}<span id="bagCount" hidden></span></button>
    </div>
  </div></header>
  <main class="container">
    <div class="breadcrumb"><a href="/">Shop</a>${icon("chevron-right")}<span id="category"></span>${icon("chevron-right")}<span id="current"></span></div>
    ${products.map((p, i) => section(p, i, isHarbor)).join("\n")}
  </main>
  <footer class="container">${name} demo store <a href="#top">Back to top ↑</a></footer>
  <dialog id="shopDialog"><div class="modal-heading"><h2></h2><button aria-label="Close">${icon("x")}</button></div><div class="modal-body"></div></dialog>
  <div id="toast" role="status" hidden></div>
</body>
</html>`;
  fs.writeFileSync(path.resolve(__dirname, "../dashboard", file), html);
}
build("Orbit", orbit, "store.html");
build("Harbor", harbor, "harbor.html");
