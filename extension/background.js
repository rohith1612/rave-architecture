/* RAVE MV3 service worker */
chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: "#613df5" });
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "RAVE_CLEAR_BADGE" && sender.tab) {
    chrome.action.setBadgeText({tabId: sender.tab.id, text: ""});
  }
});
