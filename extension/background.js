/* RAVE MV3 service worker */
importScripts("stores.js");
chrome.storage.local.setAccessLevel({accessLevel: "TRUSTED_CONTEXTS"});
chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: "#613df5" });
});

// Only return a display label. Proofs, order data and wallet addresses never go to a page.
async function badgeFor(gtin) {
  const {checkedPurchases = {}} = await chrome.storage.session.get("checkedPurchases");
  const saved = await chrome.storage.local.get(Object.keys(checkedPurchases));
  for (const key of Object.keys(saved)) {
    if (JSON.stringify(checkedPurchases[key]) !== JSON.stringify(saved[key])) delete saved[key];
  }
  const reviewer = RAVE_STORES.profile(saved);
  if (!reviewer) return null;
  const match = saved[`purchase:${gtin}`];
  return {source: (match || reviewer).source, tokenId: reviewer.onChain ? reviewer.tokenId : null, matched: !!match};
}

chrome.storage.onChanged.addListener(async (changes, area) => {
  const updated = area === "session" && changes.checkedPurchases;
  const invalidated = area === "local" && Object.keys(changes).some(k => k.startsWith("purchase:"));
  if (!updated && !invalidated) return;
  const tabs = await chrome.tabs.query({url: ["http://127.0.0.1/*", "http://localhost/*"]});
  for (const tab of tabs) {
    if (RAVE_STORES.name(tab.url)) chrome.tabs.sendMessage(tab.id, {type: "RAVE_REFRESH_BADGE"}).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "RAVE_BADGE" && sender.tab && RAVE_STORES.name(sender.url)) {
    badgeFor(message.gtin).then(respond, () => respond(null));
    return true;
  }
  if (message.type === "RAVE_CLEAR_BADGE" && sender.tab) {
    chrome.action.setBadgeText({tabId: sender.tab.id, text: ""});
  }
});
