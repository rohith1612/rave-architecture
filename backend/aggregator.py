"""Weighted score aggregation (NLP + graph -> 0-100 Trust Score)."""
NLP_WEIGHT = 0.55
GRAPH_WEIGHT = 0.45


def verdict(trust_score: int) -> str:
    if trust_score >= 75:
        return "Trusted"
    if trust_score >= 50:
        return "Caution"
    return "Suspicious"


def aggregate(reviews: list, graph_result: dict) -> dict:
    suspicious_count = 0
    for r in reviews:
        combined = NLP_WEIGHT * r["nlp_risk"] + GRAPH_WEIGHT * r["graph_risk"]
        # Apply the single-review language floor independently of the listing score.
        if r["nlp_risk"] >= 0.6:
            combined = max(combined, r["nlp_risk"])
        # Match Math.round in the extension, including half points.
        r["combined_risk"] = int(min(1.0, combined) * 1000 + 0.5) / 1000
        r["trust_score"] = int(100 * (1 - r["combined_risk"]) + 0.5)
        r["verdict"] = verdict(r["trust_score"])
        r["all_flags"] = r["flags"] + r["graph_flags"]
        if r["trust_score"] < 50:
            suspicious_count += 1

    n = max(len(reviews), 1)
    mean_nlp = sum(r["nlp_risk"] for r in reviews) / n
    mean_graph = sum(r["graph_risk"] for r in reviews) / n
    largest = max((c["size"] for c in graph_result.get("clusters", [])), default=0)
    # Coordinated duplicate-text clusters of 3+ accounts add a listing-level penalty.
    cluster_penalty = 0.15 if largest >= 3 else 0.0
    combined_risk = min(1.0, NLP_WEIGHT * mean_nlp + GRAPH_WEIGHT * mean_graph + cluster_penalty)
    product_score = int(100 * (1 - combined_risk) + 0.5)

    return {
        "trustScore": product_score,
        "verdict": verdict(product_score),
        "suspiciousCount": suspicious_count,
        "totalReviews": len(reviews),
        "nlpRisk": round(mean_nlp, 3),
        "graphRisk": round(mean_graph, 3),
        "clusterPenalty": cluster_penalty,
        "combinedRisk": round(combined_risk, 3),
        "formula": "trust = 100 * (1 - (0.55 * NLP_risk + 0.45 * Graph_risk + cluster_penalty))",
        "suspiciousRate": round(100 * suspicious_count / n, 1),
    }
