/* RAVE client-side pipeline — NLP + bipartite graph + TF-IDF RAG in the browser. */
const RAVE_PIPELINE = (() => {
  const SHA256 = async str => {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(str)));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
  };
  const reviewerHash = async raw => "rev_" + (await SHA256(String(raw))).slice(0, 10);
  const verdict = score => (score >= 75 ? "Trusted" : score >= 50 ? "Caution" : "Suspicious");

  async function run(product, rawReviews) {
    const enriched = [];
    for (let i = 0; i < rawReviews.length; i++) {
      const raw = rawReviews[i];
      const r = {
        ...raw,
        reviewId: raw.reviewId || `${product.id || "P"}-R${i + 1}`,
        author: RAVE_NLP.scrub(raw.author || raw.reviewerId || `Anonymous ${i + 1}`),
        timestamp: raw.timestamp || "",
      };
      r.reviewerHash = await reviewerHash(raw.reviewerId || r.author);
      Object.assign(r, RAVE_NLP.classify(r));
      enriched.push(r);
    }

    const graph = RAVE_GRAPH.analyze(String(product.id || "DEMO"), enriched);
    const n = Math.max(enriched.length, 1);
    let suspicious = 0;
    enriched.forEach(r => {
      // Strong language evidence can flag a single review even without a coordinated group.
      const weighted = 0.55 * r.nlp_risk + 0.45 * r.graph_risk;
      const risk = r.nlp_risk >= 0.6 ? Math.max(weighted, r.nlp_risk) : weighted;
      r.combined_risk = Math.round(Math.min(1, risk) * 1000) / 1000;
      r.trust_score = Math.round(100 * (1 - r.combined_risk));
      r.verdict = verdict(r.trust_score);
      r.all_flags = [...r.flags, ...r.graph_flags];
      if (r.trust_score < 50) suspicious++;
    });
    const meanNlp = enriched.reduce((s, r) => s + r.nlp_risk, 0) / n;
    const meanGraph = enriched.reduce((s, r) => s + r.graph_risk, 0) / n;
    const largest = graph.clusters.length ? Math.max(...graph.clusters.map(c => c.size)) : 0;
    const clusterPenalty = largest >= 3 ? 0.15 : 0.0;
    const combinedRisk = Math.min(1, 0.55 * meanNlp + 0.45 * meanGraph + clusterPenalty);
    const score = Math.round(100 * (1 - combinedRisk));
    const summary = {
      trustScore: score, verdict: verdict(score), suspiciousCount: suspicious,
      totalReviews: enriched.length,
      nlpRisk: Math.round(meanNlp * 1000) / 1000,
      graphRisk: Math.round(meanGraph * 1000) / 1000,
      clusterPenalty, combinedRisk: Math.round(combinedRisk * 1000) / 1000,
      formula: "trust = 100 * (1 - (0.55 * NLP_risk + 0.45 * Graph_risk + cluster_penalty))",
      suspiciousRate: Math.round((100 * suspicious / n) * 10) / 10,
    };
    return {
      product: {
        id: product.id, store: product.store, gtin: product.gtin,
        title: RAVE_NLP.scrub(product.title || "Imported Product"),
        category: product.category || "Imported", image: product.image || "📦", price: product.price || "",
      },
      summary, reviews: enriched, graph,
      explanation: RAVE_RAG.explain(summary, enriched, graph),
      reasons: RAVE_RAG.buildReasons(summary, enriched, graph),
      privacy: {
        rawReviewerIdsStored: false, orderIdSentToBackend: false,
        note: "NLP, graph, RAG and ZK all run inside the browser extension. Order ID never leaves this device.",
      },
    };
  }

  return { run };
})();
