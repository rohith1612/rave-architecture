// Only these origins participate in checkout, badge display and demo posting.
// Product identities and reviews come from the page, never from this registry.
globalThis.RAVE_STORES ??= (() => {
  const stores = {Orbit: "http://127.0.0.1:5000/", Harbor: "http://127.0.0.1:5001/"};
  const name = url => {
    const origin = new URL(url).origin.replace("http://localhost:", "http://127.0.0.1:");
    return Object.keys(stores).find(key => stores[key] === origin + "/");
  };
  const supported = store => Object.hasOwn(stores, store);
  const other = store => Object.keys(stores).find(key => key !== store);
  const listing = (store, gtin) => stores[store] + (gtin ? `?gtin=${encodeURIComponent(gtin)}` : "");
  // The first valid badge identifies this reviewer even after another purchase.
  const profile = purchases => Object.values(purchases).sort((a, b) => a.verifiedAt - b.verifiedAt)[0];
  return {name, other, listing, supported, profile};
})();
