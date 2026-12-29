/* RAVE client-side bipartite graph + coordinated-fraud engine — mirrors backend/graph_analysis.py */
const RAVE_GRAPH = (() => {
  function parseTs(v) {
    const d = new Date(String(v || ""));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function connectedComponents(adjacency) {
    const seen = new Set();
    const comps = [];
    for (const node of adjacency.keys()) {
      if (seen.has(node)) continue;
      const comp = [], stack = [node];
      seen.add(node);
      while (stack.length) {
        const cur = stack.pop();
        comp.push(cur);
        for (const nb of (adjacency.get(cur) || [])) {
          if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
        }
      }
      comps.push(comp);
    }
    return comps;
  }

  function analyze(productId, enriched) {
    const productKey = `product:${productId}`;
    const graphAdj = new Map([[productKey, []]]);
    enriched.forEach(r => {
      graphAdj.set(r.reviewerHash, [productKey]);
      graphAdj.get(productKey).push(r.reviewerHash);
    });

    // Duplicate / near-duplicate text clusters (connected components of Jaccard >= 0.75)
    const dupAdj = new Map(enriched.map(r => [r.reviewerHash, new Set()]));
    for (let i = 0; i < enriched.length; i++) {
      for (let j = i + 1; j < enriched.length; j++) {
        if (RAVE_NLP.jaccard(enriched[i].clean_text, enriched[j].clean_text) >= 0.75) {
          dupAdj.get(enriched[i].reviewerHash).add(enriched[j].reviewerHash);
          dupAdj.get(enriched[j].reviewerHash).add(enriched[i].reviewerHash);
        }
      }
    }
    const components = connectedComponents(dupAdj)
      .filter(c => c.length >= 2)
      .sort((a, b) => b.length - a.length);
    const memberToCluster = {};
    const clusters = components.map((comp, i) => {
      const id = `C${i + 1}`;
      const members = [...comp].sort();
      members.forEach(m => { memberToCluster[m] = id; });
      const sample = enriched.find(r => comp.includes(r.reviewerHash)).clean_text;
      return {
        id, type: "duplicate_text", size: members.length, members,
        sampleText: sample.length > 130 ? sample.slice(0, 130) + "..." : sample,
        risk: Math.min(1, 0.35 + 0.18 * members.length),
      };
    });

    // Temporal burst: largest window of >= 4 reviews within 30 minutes
    const timed = enriched.map(r => ({ r, t: parseTs(r.timestamp) }))
      .filter(x => x.t).sort((a, b) => a.t - b.t);
    const bursts = [];
    timed.forEach((start, i) => {
      const window = timed.slice(i).filter(x => (x.t - start.t) / 1000 <= 1800);
      if (window.length >= 4) {
        bursts.push({
          start: start.r.reviewerHash,
          members: window.map(x => x.r.reviewerHash),
          minutes: Math.round(((window[window.length - 1].t - start.t) / 60000) * 10) / 10,
        });
      }
    });
    bursts.sort((a, b) => b.members.length - a.members.length);
    const topBurst = bursts[0] || null;
    const burstMembers = new Set(topBurst ? topBurst.members : []);

    // Per-review graph risk + flags
    enriched.forEach(r => {
      const rh = r.reviewerHash;
      const gflags = [];
      let grisk = 0;
      const cid = memberToCluster[rh];
      if (cid) {
        const cluster = clusters.find(c => c.id === cid);
        const w = Math.min(0.55, 0.25 + 0.10 * cluster.size);
        gflags.push({
          code: "CLUSTER", label: `Duplicate-text cluster ${cid} (${cluster.size} accounts)`,
          evidence: `Near-identical text shared with ${cluster.size - 1} other reviewers`,
          weight: Math.round(w * 1000) / 1000,
        });
        grisk += w;
      }
      if (topBurst && burstMembers.has(rh)) {
        gflags.push({
          code: "BURST", label: "Coordinated time burst",
          evidence: `${burstMembers.size} reviews within ${topBurst.minutes} min`,
          weight: 0.35,
        });
        grisk += 0.35;
      }
      const handle = String(r.author || "").toLowerCase();
      if (["deal", "coupon", "saver", "offer", "vip", "_99", "_01", "_24"].some(tok => handle.includes(tok))) {
        gflags.push({
          code: "HANDLE", label: "Promotional/throwaway-looking handle",
          evidence: `author='${r.author}'`, weight: 0.15,
        });
        grisk += 0.15;
      }
      r.graph_risk = Math.round(Math.min(1, grisk) * 1000) / 1000;
      r.graph_flags = gflags;
      r.cluster = cid || null;
    });

    const ratings = enriched.map(r => Number.parseInt(r.rating ?? 3, 10) || 3);
    const mean = ratings.reduce((a, b) => a + b, 0) / Math.max(ratings.length, 1);
    const std = Math.sqrt(ratings.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(ratings.length, 1));

    const nodes = [{ id: productKey, kind: "product", label: "Product", risk: 0 }].concat(
      enriched.map(r => ({
        id: r.reviewerHash, kind: "reviewer", label: r.author,
        risk: r.graph_risk, cluster: r.cluster,
      }))
    );
    const edges = enriched.map(r => ({
      source: productKey, target: r.reviewerHash, risk: r.graph_risk,
    }));
    const stats = {
      nodes: graphAdj.size,
      edges: enriched.length,
      components: connectedComponents(graphAdj).length,
      largestCluster: clusters.length ? Math.max(...clusters.map(c => c.size)) : 1,
      burstDetected: Boolean(topBurst),
      burstWindowMinutes: topBurst ? topBurst.minutes : 0,
      meanRating: Math.round(mean * 100) / 100,
      ratingStdDev: Math.round(std * 100) / 100,
    };
    return { clusters, burst: topBurst, stats, nodes, edges };
  }

  return { analyze };
})();
