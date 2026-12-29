"""Offline Hugging Face review sentiment and interpretable risk signals."""
import re
import os
from pathlib import Path

USE_MODEL = os.getenv("RAVE_NLP") == "tinybert"
ENGINE = "TinyBERT · Amazon polarity + linguistic signals" if USE_MODEL else "Phase 1 · linguistic rules"
if USE_MODEL:
    import numpy as np
    import onnxruntime as ort
    from transformers import BertTokenizerFast
    MODEL_DIR = Path(__file__).resolve().parents[1] / "models" / "tinybert"
    TOKENIZER = BertTokenizerFast.from_pretrained(str(MODEL_DIR), local_files_only=True)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    MODEL = ort.InferenceSession(str(MODEL_DIR / "model.onnx"), options, providers=["CPUExecutionProvider"])


def predict_sentiments(texts):
    """Amazon polarity is evidence for rating mismatch, not a fraud probability."""
    if not USE_MODEL:
        return [None] * len(texts)
    predictions = []
    for start in range(0, len(texts), 32):
        tokens = TOKENIZER(texts[start:start + 32], return_tensors="np",
                           padding=True, truncation=True, max_length=256)
        logits = MODEL.run(None, dict(tokens))[0]
        for negative, positive in logits:
            confidence = 1 / (1 + np.exp(-abs(positive - negative)))
            predictions.append(("positive" if positive > negative else "negative", round(float(confidence), 4)))
    return predictions

PROMO_PHRASES = [
    "buy now", "must buy", "limited offer", "100% guaranteed", "best ever",
    "amazing product", "top quality", "order now", "discount", "free shipping",
    "don't miss", "best deal", "super quality", "highly recommended by all",
    "buy this now", "buy it now", "buy immediately", "buy this product", "go buy",
    "buy it right now", "everyone should buy", "best product ever", "best in the world",
    "limited time", "use my code", "use code", "promo code", "click here", "get yours",
]
POSITIVE_WORDS = {
    "good", "great", "best", "amazing", "excellent", "love", "loved", "perfect",
    "crisp", "comfortable", "comfy", "reliable", "fast", "surprisingly", "value",
    "sturdy", "solid", "clearly", "successfully", "on time", "worth", "pleased",
}
NEGATIVE_WORDS = {
    "bad", "poor", "broken", "stopped", "crashed", "defect", "disappointing",
    "slow", "overly", "accidental", "issues", "issue", "bulky", "short", "recessed",
    "expensive", "failed", "worst", "replace", "replacement",
}
GENERIC_WORDS = {
    "amazing", "best", "ever", "product", "quality", "guaranteed", "buy", "now",
    "must", "offer", "limited", "excellent", "perfect", "super", "awesome",
}
STOPWORDS = {
    "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "to", "of",
    "for", "in", "on", "with", "it", "this", "that", "my", "i", "me", "been",
    "for", "my", "at", "as", "no", "so", "be", "very", "after", "had", "have",
}


def tokenize(text: str):
    return re.findall(r"[a-z0-9']+", text.lower())


def content_tokens(text: str):
    return [t for t in tokenize(text) if t not in STOPWORDS and len(t) > 2]


def word_count(text: str) -> int:
    return len(tokenize(text))


def jaccard(a: str, b: str) -> float:
    sa, sb = set(content_tokens(a)), set(content_tokens(b))
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def sentiment(text: str) -> str:
    tokens = set(tokenize(text))
    pos = len(tokens & POSITIVE_WORDS)
    neg = len(tokens & NEGATIVE_WORDS)
    if pos > neg + 1:
        return "positive"
    if neg > pos + 1:
        return "negative"
    return "neutral"


def scrub(text: str) -> str:
    """Normalise whitespace and strip control characters (data scrubber stage)."""
    text = re.sub(r"[\x00-\x1f\x7f]", " ", str(text or ""))
    return re.sub(r"\s+", " ", text).strip()


def classify(review: dict, prediction=None) -> dict:
    """Return {nlp_risk, flags, sentiment, word_count} for one review."""
    text = scrub(review.get("text", ""))
    rating = int(review.get("rating", 3))
    lower = re.sub(r"[^a-z0-9%']+", " ", re.sub("[’‘]", "'", text.lower())).strip()
    tokens = tokenize(text)
    wc = len(tokens)
    sent = prediction[0] if prediction and prediction[1] >= 0.95 else sentiment(text)
    flags = []

    def add(code, label, evidence, weight):
        flags.append({"code": code, "label": label, "evidence": evidence, "weight": weight})

    disclosure = re.search(
        r"(?:^|\b(?:this is|posting|writing|leaving|just) )(?:a |an |totally |obviously )*(?:fake|paid|bogus|sponsored) (?:product )?review\b"
        r"|\bi (?:was |got |am being )?paid to (?:write|post|review|rate|give)\b"
        r"|\bi(?: am|'m) a paid reviewer\b"
        r"|\bi(?: have|'ve)? (?:never|didn't|did not|haven't) (?:even )?(?:buy|bought|use|used|tried|try|order|ordered) (?:this|it|the product)\b"
        r"|\bi don't own (?:this|it)\b", lower)
    if disclosure:
        add("DISCLOSURE", "Possible non-firsthand review", disclosure[0], 0.98)

    counts = {}
    for word in tokens:
        if len(word) >= 3 and word not in STOPWORDS:
            counts[word] = counts.get(word, 0) + 1
    for word, count in counts.items():
        if count >= 3 and count / wc >= 0.3:
            add("REPETITION", "Repeated wording", f"“{word[:28]}” repeated {count} times", 0.92)
            break

    # 1. Promotional call-to-action phrases
    hits = [p for p in PROMO_PHRASES if f" {p} " in f" {lower} "]
    if hits:
        add("PROMO_CTA", "Promotional call-to-action", ", ".join(hits[:3]), 0.34)

    # 2. Punctuation and shouting describe one emphasis signal; count it once.
    excl = text.count("!")
    if excl >= 3:
        add("EXCLAMATION", "Excessive exclamation marks", f"{excl} exclamation marks", 0.12)
    caps = len(re.findall(r"\b[A-Z]{3,}\b", text))
    if caps >= 3 and caps / max(wc, 1) > 0.25:
        add("ALL_CAPS", "Shouting / ALL-CAPS text", f"{caps} uppercase words", 0 if excl >= 3 else 0.12)

    # 3. Generic superlatives with little concrete detail
    generic = sum(1 for t in tokens if t in GENERIC_WORDS)
    vague = generic >= 4 and generic / max(wc, 1) > 0.35
    if vague:
        add("GENERIC", "Generic superlatives, lacking product detail",
            f"{generic}/{wc} generic promotional tokens", 0.20)

    # 4. Very short review
    if wc < 8:
        add("SHORT", "Very short / low-information review", f"{wc} words", 0.10)

    # 5. Rating–sentiment mismatch
    if rating >= 5 and sent == "negative":
        add("MISMATCH", "5-star rating with negative wording", f"rating={rating}, sentiment={sent}", 0.42)
    elif rating <= 2 and sent == "positive":
        add("MISMATCH", "Low rating with positive promotional wording",
            f"rating={rating}, sentiment={sent}", 0.42)

    # 6. Rating extremity (slight signal only)
    if rating in (1, 5) and wc < 20 and not flags:
        add("EXTREME_SHORT", "Extreme rating with little justification",
            f"rating={rating}, {wc} words", 0.08)

    # Saturate weighted sum into [0, 1]
    emphatic = excl >= 3 or any(f["code"] == "ALL_CAPS" for f in flags)
    pitch = len(hits) >= 2 or (hits and (emphatic or vague)) or (vague and emphatic)
    nlp_risk = min(1.0, max(0.65 if pitch else 0, sum(f["weight"] for f in flags)))
    return {
        "nlp_risk": round(nlp_risk, 3),
        "flags": flags,
        "sentiment": sent,
        **({"modelSentiment": prediction[0], "modelConfidence": prediction[1]} if prediction else {}),
        "word_count": wc,
        "clean_text": text,
    }
