const $ = selector => document.querySelector(selector);
const products = [...document.querySelectorAll("[data-product-section]")];
const store = $('meta[property="og:site_name"]').content;
const gtin = p => p.querySelector('[itemprop=gtin13]').content;
const tabs = [...document.querySelectorAll("[data-tab]")];
const popup = $("#shopDialog");
const cart = new Map();
const saved = new Set();
const title = p => p.querySelector("h1").textContent;
const rupees = n => "₹" + n.toLocaleString("en-IN");
const icon = name => `<svg class="icon" aria-hidden="true"><use href="/assets/icons.svg#${name}"/></svg>`;
let product = products[0], toastTimer;

function toast(text) {
  clearTimeout(toastTimer);
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  toastTimer = setTimeout(() => $("#toast").hidden = true, 2700);
}

function selectProduct(next) {
  product = next;
  products.forEach((p, i) => {
    p.hidden = p !== product;
    tabs[i].setAttribute("aria-pressed", String(!p.hidden));
  });
  $("#current").textContent = title(product);
  $("#category").textContent = product.dataset.category;
  document.title = `${title(product)} · ${store}`;
  history.replaceState(null, "", `?gtin=${gtin(product)}`);
}
tabs.forEach((tab, i) => tab.onclick = () => selectProduct(products[i]));
const requested = new URLSearchParams(location.search).get("gtin");
selectProduct(products.find(p => gtin(p) === requested) || product);

function modal(heading, content, zoom = false) {
  popup.classList.toggle("zoom", zoom);
  $(".modal-heading h2").textContent = heading;
  $(".modal-body").innerHTML = content;
  if (!popup.open) popup.showModal();
}
$(".modal-heading button").onclick = () => popup.close();
popup.onclick = e => { if (e.target === popup && !popup.matches(":hover")) popup.close(); };

function showPhoto(n) {
  const stage = product.querySelector(".stage");
  const views = [...product.querySelectorAll("[data-view]")];
  views.forEach((v, i) => v.setAttribute("aria-pressed", String(i === n)));
  stage.dataset.angle = n;
  stage.classList.toggle("photo", n === 3);
  stage.firstElementChild.src = views[n].firstElementChild.src;
  stage.firstElementChild.alt = `${title(product)} · ${views[n].ariaLabel}`;
}

function updateBag() {
  const count = [...cart.values()].reduce((s, item) => s + item.qty, 0);
  $("#bagCount").hidden = !count;
  $("#bagCount").textContent = count;
}
function add() {
  const {productId, color, price} = product.dataset;
  const key = `${productId}-${color}`;
  const item = cart.get(key) || {product, color, price: Number(price), qty: 0,
    shade: product.querySelector(".choice span").textContent, src: product.querySelector("[data-view] img").src};
  item.qty++;
  cart.set(key, item);
  updateBag();
  toast(`${title(product)} added to your cart`);
}
function itemRow(p, src, detail, buttons = "") {
  const item = document.createElement("div");
  item.className = "item";
  item.innerHTML = `<button><img src="${src}" alt=""><span>${title(p)}<small>${detail}</small></span></button>${buttons}`;
  item.firstElementChild.onclick = () => { selectProduct(p); popup.close(); window.scrollTo(0, 0); };
  return item;
}
function showCart() {
  modal("Your cart", cart.size ? "" : "<p>Your cart is empty. Choose a product to get started.</p>");
  if (!cart.size) return;
  let total = 0;
  cart.forEach((item, key) => {
    total += item.qty * item.price;
    const row = itemRow(item.product, item.src, `${item.shade} · ${rupees(item.price)}`,
      `<div class="quantity"><button aria-label="Remove one">${icon(item.qty === 1 ? "trash-2" : "minus")}</button>
      ${item.qty}<button aria-label="Add one">${icon("plus")}</button></div>`);
    row.querySelectorAll(".quantity button").forEach((b, i) => b.onclick = () => {
      item.qty += i ? 1 : -1;
      if (!item.qty) cart.delete(key);
      updateBag(); showCart();
    });
    $(".modal-body").append(row);
  });
  $(".modal-body").insertAdjacentHTML("beforeend", `<p>Demo total: <b>${rupees(total)}</b> · No payment required</p>
    <button class="solid">Place demo order</button>`);
  $(".modal-body .solid").onclick = () => {
    const productIds = new Set([...cart.values()].map(item => gtin(item.product)));
    cart.clear();
    $("#toast").hidden = true;
    updateBag();
    const number = 100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000;
    modal("Order confirmed", `<p>Thank you for shopping at ${store}. No payment was taken.</p>
      <p>Order ID: <strong id="orderNumber" data-products="${[...productIds].join(" ")}">ORD-2026-${number}</strong></p>
      <button class="solid">Continue shopping</button>`);
    $(".modal-body .solid").onclick = () => popup.close();
  };
}
function listProducts(items) {
  $(".matches").replaceChildren(...items.map(p => itemRow(p, p.querySelector("[data-view] img").src, rupees(+p.dataset.price))));
  if (!items.length) $(".matches").innerHTML = "<p>No matching products.</p>";
}
$("#openSearch").onclick = () => {
  modal(`Search ${store}`, '<input placeholder="Find a product" aria-label="Search" autofocus><div class="matches"></div>');
  listProducts(products);
  $(".modal-body input").oninput = e => listProducts(products.filter(p =>
    `${title(p)} ${p.dataset.category}`.toLowerCase().includes(e.target.value.trim().toLowerCase())));
};
$("#openCart").onclick = showCart;
$("#openFavourites").onclick = () => {
  modal("Favourites", '<div class="matches"></div>');
  if (saved.size) listProducts([...saved]);
  else $(".matches").innerHTML = "<p>Tap the heart next to a product to save it here.</p>";
};

document.addEventListener("click", e => {
  const btn = e.target.closest("button");
  if (!btn) return;
  if (btn.matches("[data-view]")) showPhoto(+btn.dataset.view);
  if (btn.matches(".stage")) modal(title(product), `<img alt="" src="${btn.firstElementChild.src}">`, true);
  if (btn.matches("[data-shade]")) {
    product.dataset.color = btn.dataset.shade;
    product.querySelector(".choice span").textContent = btn.title;
    product.querySelectorAll("[data-shade]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    product.querySelectorAll("[data-view] img").forEach((img, i) =>
      img.src = `/assets/${product.dataset.model}-${product.dataset.color}-${i}.webp`);
    showPhoto(0);
  }
  if (btn.matches(".heart")) {
    if (saved.has(product)) saved.delete(product); else saved.add(product);
    btn.setAttribute("aria-pressed", String(saved.has(product)));
    $("#openFavourites").classList.toggle("saved", saved.size > 0);
    toast(saved.has(product) ? "Saved to favourites" : "Removed from favourites");
  }
  if (btn.matches(".buy")) add();
  if (btn.matches(".helpful")) {
    const count = btn.querySelector("span");
    const up = btn.getAttribute("aria-pressed") !== "true";
    count.textContent = `(${Number(count.textContent.slice(1, -1)) + (up ? 1 : -1)})`;
    btn.setAttribute("aria-pressed", String(up));
  }
});
document.addEventListener("change", e => {
  if (!e.target.matches(".sort select")) return;
  const container = product.querySelector(".reviews");
  const order = e.target.value;
  const reviews = [...container.children].sort(({dataset: a}, {dataset: b}) => {
    if (order === "recent") return b.timestamp.localeCompare(a.timestamp);
    if (order === "high") return b.rating - a.rating;
    if (order === "low") return a.rating - b.rating;
    return a.index - b.index;
  });
  container.replaceChildren(...reviews);
});
