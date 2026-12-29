"""Bipartite reviewer-product graph and coordinated-fraud engine (NetworkX)."""
from collections import defaultdict
from datetime import datetime, timezone
import networkx as nx

from nlp_classifier import jaccard, scrub


def _parse_ts(value):
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def analyze_graph(product_id: str, enriched_reviews: list) -> dict:
    """Builds a bipartite graph, detects duplicate-text clusters and bursts."""
    graph = nx.Graph()
    graph.add_node(f"product:{product_id}", kind="product", label="Product")

    for r in enriched_reviews:
        graph.add_node(r["reviewerHash"], kind="reviewer", label=r["author"])
        graph.add_edge(f"product:{product_id}", r["reviewerHash"], kind="reviews")

    # Duplicate / near-duplicate text clusters (reviewer subgraph)
    dup_graph = nx.Graph()
    for r in enriched_reviews:
        dup_graph.add_node(r["reviewerHash"])
    for i, a in enumerate(enriched_reviews):
        for b in enriched_reviews[i + 1:]:
            if jaccard(a["clean_text"], b["clean_text"]) >= 0.75:
                dup_graph.add_edge(a["reviewerHash"], b["reviewerHash"])

    dup_components = [c for c in nx.connected_components(dup_graph) if len(c) >= 2]
    dup_member_to_cluster = {}
    clusters = []
    for idx, comp in enumerate(sorted(dup_components, key=len, reverse=True), start=1):
        cid = f"C{idx}"
        members = sorted(comp)
        for m in members:
            dup_member_to_cluster[m] = cid
        sample = next(r["clean_text"] for r in enriched_reviews if r["reviewerHash"] in comp)
        clusters.append({
            "id": cid,
            "type": "duplicate_text",
            "size": len(members),
            "members": members,
            "sampleText": sample[:130] + ("..." if len(sample) > 130 else ""),
            "risk": min(1.0, 0.35 + 0.18 * len(members)),
        })

    # Temporal burst detection (reviews sorted by timestamp)
    timed = [(r, _parse_ts(r.get("timestamp"))) for r in enriched_reviews]
    timed = [(r, t) for r, t in timed if t is not None]
    timed.sort(key=lambda x: x[1])
    bursts = []
    for start in range(len(timed)):
        window = [x for x in timed[start:] if (x[1] - timed[start][1]).total_seconds() <= 1800]
        if len(window) >= 4:
            bursts.append({
                "start": timed[start][0]["reviewerHash"],
                "members": [r["reviewerHash"] for r, _ in window],
                "minutes": round((window[-1][1] - timed[start][1]).total_seconds() / 60, 1),
            })
    # Keep the largest non-redundant burst
    bursts.sort(key=lambda b: len(b["members"]), reverse=True)
    top_burst = bursts[0] if bursts else None

    burst_members = set(top_burst["members"]) if top_burst else set()
    component_sizes = [len(c) for c in nx.connected_components(graph)]

    # Per-review graph risk
    for r in enriched_reviews:
        rh = r["reviewerHash"]
        gflags = []
        grisk = 0.0
        cid = dup_member_to_cluster.get(rh)
        if cid:
            cluster = next(c for c in clusters if c["id"] == cid)
            gflags.append({
                "code": "CLUSTER", "label": f"Duplicate-text cluster {cid} ({cluster['size']} accounts)",
                "evidence": f"Near-identical text shared with {cluster['size'] - 1} other reviewers",
                "weight": round(min(0.55, 0.25 + 0.10 * cluster["size"]), 3),
            })
            grisk += min(0.55, 0.25 + 0.10 * cluster["size"])
        if rh in burst_members and top_burst:
            gflags.append({
                "code": "BURST", "label": "Coordinated time burst",
                "evidence": f"{len(burst_members)} reviews within {top_burst['minutes']} min",
                "weight": 0.35,
            })
            grisk += 0.35
        # Suspicious handle heuristic
        handle = str(r.get("author", "")).lower()
        if any(tok in handle for tok in ("deal", "coupon", "saver", "offer", "vip", "_99", "_01", "_24")):
            gflags.append({
                "code": "HANDLE", "label": "Promotional/throwaway-looking handle",
                "evidence": f"author='{r.get('author')}'", "weight": 0.15,
            })
            grisk += 0.15
        r["graph_risk"] = round(min(1.0, grisk), 3)
        r["graph_flags"] = gflags
        r["cluster"] = cid

    ratings = [int(r.get("rating", 3)) for r in enriched_reviews]
    mean_rating = sum(ratings) / max(len(ratings), 1)
    rating_std = (sum((x - mean_rating) ** 2 for x in ratings) / max(len(ratings), 1)) ** 0.5

    # Renderable graph payload for dashboard SVG
    nodes = [
        {"id": f"product:{product_id}", "kind": "product", "label": "Product", "risk": 0}
    ] + [
        {"id": r["reviewerHash"], "kind": "reviewer", "label": r["author"],
         "risk": r["graph_risk"], "cluster": r["cluster"]}
        for r in enriched_reviews
    ]
    edges = [
        {"source": f"product:{product_id}", "target": r["reviewerHash"], "risk": r["graph_risk"]}
        for r in enriched_reviews
    ]

    stats = {
        "nodes": graph.number_of_nodes(),
        "edges": graph.number_of_edges(),
        "components": len(component_sizes),
        "largestCluster": max((c["size"] for c in clusters), default=1),
        "burstDetected": bool(top_burst),
        "burstWindowMinutes": top_burst["minutes"] if top_burst else 0,
        "meanRating": round(mean_rating, 2),
        "ratingStdDev": round(rating_std, 2),
    }
    return {"clusters": clusters, "burst": top_burst, "stats": stats,
            "nodes": nodes, "edges": edges}
