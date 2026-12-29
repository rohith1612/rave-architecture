"""RAG explainability engine: TF-IDF evidence retrieval + grounded explanation.

Retrieves curated evidence chunks from models/rag_kb.json for the flags actually
triggered by the NLP + graph stages, then produces a cited explanation. If
OLLAMA_MODEL is set and Ollama is reachable, the retrieved chunks are passed to
the local LLM as grounded context; otherwise a deterministic template produces
the same evidence-cited text (reliable for offline demos).
"""
import json
import math
import os
import urllib.request
from collections import Counter
from functools import lru_cache
from pathlib import Path
import faiss
import numpy as np
from langchain_core.prompts import PromptTemplate
from langchain_core.runnables import RunnableLambda

from nlp_classifier import tokenize

KB_PATH = Path(__file__).resolve().parent.parent / "models" / "rag_kb.json"
STOPWORDS = {"the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "with", "by", "from"}


def load_kb():
    return json.loads(KB_PATH.read_text(encoding="utf-8"))


def _terms(text):
    return [t for t in tokenize(text) if t not in STOPWORDS and len(t) > 2]


@lru_cache(maxsize=1)
def _index():
    kb = load_kb()
    docs = [_terms(f"{d['title']} {d['category']} {d['text']} {d['source']}") for d in kb]
    df = Counter(t for doc in docs for t in set(doc))
    vocab = sorted(df)
    idf = np.array([math.log((len(docs) + 1) / (df[t] + 1)) for t in vocab], dtype="float32")

    def embed(texts):
        counts = [Counter(ts) for ts in texts]
        vectors = np.array([[c[t] for t in vocab] for c in counts], dtype="float32") * idf
        faiss.normalize_L2(vectors)
        return vectors

    index = faiss.IndexFlatIP(len(vocab))
    index.add(embed(docs))
    return kb, index, embed


def retrieve(query: str, k: int = 3):
    """Cosine search on local TF-IDF embeddings; no embedding service."""
    kb, index, embed = _index()
    scores, indices = index.search(embed([_terms(query)]), min(k, len(kb)))
    return [dict(kb[i], score=round(float(score), 3))
            for score, i in zip(scores[0], indices[0]) if score > 0]


FLAG_QUERY_HINTS = {
    "PROMO_CTA": "promotional language call to action buy now",
    "DISCLOSURE": "paid fake review disclosure firsthand experience",
    "REPETITION": "repeated words repetitive spam",
    "EXCLAMATION": "excessive exclamation promotional spam",
    "ALL_CAPS": "shouting all caps fake review",
    "GENERIC": "generic superlatives without product details",
    "SHORT": "short low information review",
    "MISMATCH": "rating sentiment mismatch",
    "EXTREME_SHORT": "extreme rating little justification",
    "CLUSTER": "duplicate near identical text reviewer cluster coordinated fraud",
    "BURST": "temporal burst detection coordinated posting",
    "HANDLE": "suspicious reviewer identifier handles",
}


def _local_llm_explanation(prompt: str, model: str, timeout: int = 6):
    try:
        payload = json.dumps({
            "model": model,
            "prompt": prompt,
            "stream": False,
            "options": {"num_predict": 180, "temperature": 0.2},
        }).encode("utf-8")
        req = urllib.request.Request(
            "http://127.0.0.1:11434/api/generate", data=payload,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8")).get("response", "").strip()
    except Exception:
        return None


FLAG_CITATIONS = {
    "DISCLOSURE": "KB-11", "REPETITION": "KB-11",
    "PROMO_CTA": "KB-03", "EXCLAMATION": "KB-03", "ALL_CAPS": "KB-03",
    "GENERIC": "KB-04", "SHORT": "KB-04", "EXTREME_SHORT": "KB-05",
    "MISMATCH": "KB-05", "CLUSTER": "KB-01", "BURST": "KB-02",
    "HANDLE": "KB-07",
}


def build_reasons(summary: dict, reviews: list, graph_result: dict, limit: int = 3) -> list:
    """Top 2-3 evidence-backed reasons for the popup and on-page review badges."""
    grouped = {}
    for r in reviews:
        for f in r["all_flags"]:
            key = f["code"]
            if key not in grouped:
                grouped[key] = {
                    "code": key,
                    "label": f["label"],
                    "evidence": f["evidence"],
                    "occurrences": 0,
                    "weight": f["weight"],
                    "citation": FLAG_CITATIONS.get(key, "KB-08"),
                }
            grouped[key]["occurrences"] += 1
    reasons = sorted(grouped.values(), key=lambda x: (x["occurrences"] * x["weight"]), reverse=True)
    if len(reasons) < 2 and not graph_result["clusters"]:
        reasons.append(dict(code="UNIQUE", label="Distinct review text", citation="KB-01",
                            evidence=f"No near-duplicate clusters across {summary['totalReviews']} reviews."))
    if len(reasons) < 2:
        reasons.append(dict(code="RISK", label="Language risk", citation="KB-08",
                            evidence=f"Average linguistic risk: {summary['nlpRisk']:.0%} across {summary['totalReviews']} reviews."))
    if graph_result["stats"]["burstDetected"] and not any(r["code"] == "BURST" for r in reasons[:limit]):
        reasons.insert(0, {
            "code": "BURST", "label": "Coordinated time burst",
            "evidence": f"{len(graph_result['burst']['members'])} reviews within "
                        f"{graph_result['stats']['burstWindowMinutes']} minutes",
            "occurrences": 1, "citation": "KB-02",
        })
    return reasons[:limit]


def _context(inputs):
    product, reviews, graph_result = inputs["product"], inputs["reviews"], inputs["graph"]
    all_flags = [f for r in reviews for f in r["all_flags"]]
    codes = list(dict.fromkeys(f["code"] for f in all_flags))
    query = " ".join(FLAG_QUERY_HINTS.get(c, c.lower()) for c in codes) or \
            "weighted trust score aggregation genuine review evidence"
    if graph_result["clusters"]:
        query += " bipartite graph reviewer cluster"
    query += " privacy preserving zero knowledge evidence grounded explanation"

    return dict(inputs, flags=all_flags, query=f"{product.get('title', '')} {query}")


def _generate(inputs):
    query, evidence, all_flags = inputs["query"], inputs["evidence"], inputs["flags"]
    summary, graph_result = inputs["summary"], inputs["graph"]
    citations = ", ".join(e["id"] for e in evidence) or "KB-08"

    flag_counts = Counter(f["label"] for f in all_flags)
    top_flags = [f"{label} ({cnt}x)" for label, cnt in flag_counts.most_common(4)]
    verdict = summary["verdict"]
    score = summary["trustScore"]

    if verdict == "Trusted":
        headline = (f"Trust Score {score}/100 — Trusted. The {summary['totalReviews']} analysed "
                    f"reviews show mostly specific, balanced language and no coordinated posting clusters.")
    elif verdict == "Caution":
        headline = (f"Trust Score {score}/100 — Caution. Some linguistic or behavioural signals "
                    f"were detected; treat extreme ratings on this listing with care.")
    else:
        headline = (f"Trust Score {score}/100 — Suspicious. {summary['suspiciousCount']} of "
                    f"{summary['totalReviews']} reviews triggered deception or coordination indicators.")

    details = []
    if top_flags:
        details.append("Primary evidence: " + "; ".join(top_flags) + ".")
    if graph_result["clusters"]:
        c = graph_result["clusters"][0]
        details.append(f"Graph analysis found cluster {c['id']} with {c['size']} accounts posting "
                       f"near-identical text ('{c['sampleText'][:70]}...').")
    if graph_result["stats"]["burstDetected"]:
        details.append(f"{len(graph_result['burst']['members'])} reviews were posted within a "
                       f"{graph_result['stats']['burstWindowMinutes']} minute window, consistent "
                       f"with a coordinated burst.")
    details.append(f"Score computed as {summary['formula']}. Grounded in retrieved knowledge "
                   f"[{citations}].")

    deterministic_text = headline + " " + " ".join(details)
    engine = "LangChain · FAISS · local template"

    model = os.environ.get("OLLAMA_MODEL")
    if model and "cloud" not in model.lower():
        context = "\n".join(f"[{e['id']}] {e['title']}: {e['text']}" for e in evidence)
        prompt = PromptTemplate.from_template(
            "Explain the RAVE verdict in 3 short sentences. Use ONLY this evidence and cite its IDs.\n"
            "Score: {score}/100 ({verdict}). Flags: {flags}.\nEvidence:\n{context}"
        ).format(score=score, verdict=verdict, flags=", ".join(top_flags) or "none", context=context)
        llm_text = _local_llm_explanation(prompt, model)
        if llm_text and any(f"[{e['id']}]" in llm_text for e in evidence):
            deterministic_text = headline + " " + llm_text
            engine = f"LangChain · FAISS · Ollama:{model}"

    return {
        "engine": engine,
        "query": query,
        "text": deterministic_text,
        "evidence": evidence,
        "flagSummary": dict(flag_counts),
    }


_rag = (RunnableLambda(_context)
        | RunnableLambda(lambda ctx: dict(ctx, evidence=retrieve(ctx["query"])))
        | RunnableLambda(_generate))


def explain(summary, reviews, graph_result, product=None):
    return _rag.invoke(dict(product=product or {}, summary=summary, reviews=reviews, graph=graph_result))
