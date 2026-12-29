// Only extension pages can read session storage. Keep one snapshot per recent listing.
const RAVE_SCANS = (() => {
  const photos = {P1001: "buds", P1002: "band", P1003: "kettle"};
  const image = scan => scan.demo && Object.hasOwn(photos, scan.product.id)
    ? `assets/${photos[scan.product.id]}.webp` : "assets/logo.svg";
  const url = scan => chrome.runtime.getURL("dashboard.html") +
    (scan ? `?scan=${encodeURIComponent(scan.scanId)}` : "");

  async function list() {
    const {scans = []} = await chrome.storage.session.get("scans");
    return scans;
  }

  async function save(result, demo) {
    const {product, summary, graph, reasons, explanation, analysisId} = result;
    const scan = {
      scanId: crypto.randomUUID(), demo, product, summary, reasons, graph, explanation, analysisId,
      reviews: result.reviews.map(({reviewerHash, author, rating, verifiedPurchase, mine, clean_text, nlp_risk, graph_risk,
                                    trust_score, verdict, all_flags}) =>
        ({reviewerHash, author, rating, verifiedPurchase, mine, clean_text, nlp_risk, graph_risk, trust_score, verdict, all_flags})),
    };
    const previous = (await list()).filter(s => s.demo !== demo || s.product.id !== product.id ||
      (!demo && s.product.title !== product.title));
    await chrome.storage.session.set({scans: [scan, ...previous.slice(0, 2)]});
    return scan;
  }

  async function attachEvidence(scanId, analysisId, explanation) {
    const scans = await list();
    const scan = scans.find(s => s.scanId === scanId);
    if (!scan) return;
    Object.assign(scan, {analysisId, explanation});
    await chrome.storage.session.set({scans});
  }

  return {list, save, attachEvidence, url, image};
})();
