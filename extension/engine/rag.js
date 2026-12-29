/* RAVE client-side TF-IDF RAG explainability — mirrors backend/rag_engine.py */
const RAVE_RAG = (() => {
  const RAG_STOPWORDS = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "with", "by", "from"]);
  const FLAG_QUERY_HINTS = {
    PROMO_CTA: "promotional language call to action buy now",
    DISCLOSURE: "paid fake review disclosure firsthand experience",
    REPETITION: "repeated words repetitive spam",
    EXCLAMATION: "excessive exclamation promotional spam",
    ALL_CAPS: "shouting all caps fake review",
    GENERIC: "generic superlatives without product details",
    SHORT: "short low information review",
    MISMATCH: "rating sentiment mismatch",
    EXTREME_SHORT: "extreme rating little justification",
    CLUSTER: "duplicate near identical text reviewer cluster coordinated fraud",
    BURST: "temporal burst detection coordinated posting",
    HANDLE: "suspicious reviewer identifier handles",
  };

  const terms = text => RAVE_NLP.tokenize(text).filter(t => !RAG_STOPWORDS.has(t) && t.length > 2);
  const tf = ts => {
    const counts = {};
    ts.forEach(t => { counts[t] = (counts[t] || 0) + 1; });
    const total = Math.max(ts.length, 1);
    const out = {};
    Object.entries(counts).forEach(([t, c]) => { out[t] = c / total; });
    return out;
  };

  function retrieve(query, k = 3, kb = RAVE_KB) {
    const docs = kb.map(d => terms(`${d.title} ${d.category} ${d.text} ${d.source}`));
    const df = {};
    docs.forEach(doc => new Set(doc).forEach(t => { df[t] = (df[t] || 0) + 1; }));
    const n = Math.max(docs.length, 1);
    const vec = ts => {
      const tfs = tf(ts), out = {};
      Object.entries(tfs).forEach(([t, v]) => {
        out[t] = v * Math.log((n + 1) / ((df[t] || 0) + 1)) + 1e-9;
      });
      return out;
    };
    const qvec = vec(terms(query));
    let qn = 0;
    Object.values(qvec).forEach(v => { qn += v * v; });
    qn = Math.sqrt(qn) || 1;
    const scored = docs.map((doc, i) => {
      const dvec = vec(doc);
      let dot = 0, dn = 0;
      Object.entries(qvec).forEach(([t, v]) => { if (dvec[t] !== undefined) dot += v * dvec[t]; });
      Object.values(dvec).forEach(v => { dn += v * v; });
      dn = Math.sqrt(dn) || 1;
      return { score: Math.round((dot / (qn * dn)) * 1000) / 1000, doc: kb[i] };
    }).sort((a, b) => b.score - a.score);
    return scored.slice(0, k).filter(x => x.score > 0).map(x => ({
      id: x.doc.id, title: x.doc.title, category: x.doc.category,
      source: x.doc.source, score: x.score, text: x.doc.text,
    }));
  }

  function buildReasons(summary, reviews, graphResult, limit = 3) {
    const grouped = {};
    reviews.forEach(r => (r.all_flags || []).forEach(f => {
      if (!grouped[f.code]) grouped[f.code] = {
        code: f.code, label: f.label, evidence: f.evidence,
        occurrences: 0, weight: f.weight, citation: RAVE_FLAG_CITATIONS[f.code] || "KB-08",
      };
      grouped[f.code].occurrences++;
    }));
    const reasons = Object.values(grouped)
      .sort((a, b) => b.occurrences * b.weight - a.occurrences * a.weight);
    if (reasons.length < 2 && !graphResult.clusters.length) reasons.push({
      code: "UNIQUE", label: "Distinct review text", citation: "KB-01",
      evidence: `No near-duplicate clusters across ${summary.totalReviews} reviews.`,
    });
    if (reasons.length < 2) reasons.push({
      code: "RISK", label: "Language risk", citation: "KB-08",
      evidence: `Average linguistic risk: ${Math.round(summary.nlpRisk * 100)}% across ${summary.totalReviews} reviews.`,
    });
    if (graphResult.stats.burstDetected && !reasons.slice(0, limit).some(r => r.code === "BURST")) {
      reasons.unshift({
        code: "BURST", label: "Coordinated time burst",
        evidence: `${graphResult.burst.members.length} reviews within ${graphResult.stats.burstWindowMinutes} minutes`,
        occurrences: 1, citation: "KB-02",
      });
    }
    return reasons.slice(0, limit);
  }

  function explain(summary, reviews, graphResult) {
    const allFlags = reviews.flatMap(r => r.all_flags || []);
    const codes = [...new Set(allFlags.map(f => f.code))];
    let query = codes.map(c => FLAG_QUERY_HINTS[c] || c.toLowerCase()).join(" ") ||
      "weighted trust score aggregation genuine review evidence";
    if (graphResult.clusters.length) query += " bipartite graph reviewer cluster";
    query += " privacy preserving zero knowledge evidence grounded explanation";

    const evidence = retrieve(query, 3);
    const citations = evidence.map(e => e.id).join(", ") || "KB-08";
    const counts = {};
    allFlags.forEach(f => { counts[f.label] = (counts[f.label] || 0) + 1; });
    const topFlags = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4)
      .map(([label, cnt]) => `${label} (${cnt}x)`);

    let headline;
    if (summary.verdict === "Trusted") {
      headline = `Trust Score ${summary.trustScore}/100 — Trusted. The ${summary.totalReviews} analysed reviews show mostly specific, balanced language and no coordinated posting clusters.`;
    } else if (summary.verdict === "Caution") {
      headline = `Trust Score ${summary.trustScore}/100 — Caution. Some linguistic or behavioural signals were detected; treat extreme ratings on this listing with care.`;
    } else {
      headline = `Trust Score ${summary.trustScore}/100 — Suspicious. ${summary.suspiciousCount} of ${summary.totalReviews} reviews triggered deception or coordination indicators.`;
    }
    const details = [];
    if (topFlags.length) details.push("Primary evidence: " + topFlags.join("; ") + ".");
    if (graphResult.clusters.length) {
      const c = graphResult.clusters[0];
      details.push(`Graph analysis found cluster ${c.id} with ${c.size} accounts posting near-identical text ('${c.sampleText.slice(0, 70)}...').`);
    }
    if (graphResult.stats.burstDetected) {
      details.push(`${graphResult.stats.largestCluster}+ accounts posted within a ${graphResult.stats.burstWindowMinutes} minute window, consistent with a coordinated burst.`);
    }
    details.push(`Score computed as ${summary.formula}. Grounded in retrieved knowledge [${citations}].`);
    return {
      engine: "Client-side RAG (TF-IDF retrieval + evidence template)",
      query, text: headline + " " + details.join(" "), evidence, flagSummary: counts,
    };
  }

  return { retrieve, buildReasons, explain };
})();
