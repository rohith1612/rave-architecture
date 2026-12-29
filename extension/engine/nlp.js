/* RAVE client-side NLP classifier — mirrors backend/nlp_classifier.py */
const RAVE_NLP = (() => {
  const PROMO_PHRASES = [
    "buy now", "must buy", "limited offer", "100% guaranteed", "best ever",
    "amazing product", "top quality", "order now", "discount", "free shipping",
    "don't miss", "best deal", "super quality", "highly recommended by all",
    "buy this now", "buy it now", "buy immediately", "buy this product", "go buy",
    "buy it right now", "everyone should buy", "best product ever", "best in the world",
    "limited time", "use my code", "use code", "promo code", "click here", "get yours",
  ];
  const POSITIVE_WORDS = new Set([
    "good", "great", "best", "amazing", "excellent", "love", "loved", "perfect",
    "crisp", "comfortable", "comfy", "reliable", "fast", "surprisingly", "value",
    "sturdy", "solid", "clearly", "successfully", "on time", "worth", "pleased",
  ]);
  const NEGATIVE_WORDS = new Set([
    "bad", "poor", "broken", "stopped", "crashed", "defect", "disappointing",
    "slow", "overly", "accidental", "issues", "issue", "bulky", "short", "recessed",
    "expensive", "failed", "worst", "replace", "replacement",
  ]);
  const GENERIC_WORDS = new Set([
    "amazing", "best", "ever", "product", "quality", "guaranteed", "buy", "now",
    "must", "offer", "limited", "excellent", "perfect", "super", "awesome",
  ]);
  const STOPWORDS = new Set([
    "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "to", "of",
    "for", "in", "on", "with", "it", "this", "that", "my", "i", "me", "been",
    "at", "as", "no", "so", "be", "very", "after", "had", "have",
  ]);

  const tokenize = text => (String(text || "").toLowerCase().match(/[a-z0-9']+/g) || []);
  const contentTokens = text => tokenize(text).filter(t => !STOPWORDS.has(t) && t.length > 2);

  function jaccard(a, b) {
    const sa = new Set(contentTokens(a)), sb = new Set(contentTokens(b));
    if (!sa.size || !sb.size) return 0;
    let inter = 0;
    sa.forEach(t => { if (sb.has(t)) inter++; });
    return inter / (new Set([...sa, ...sb]).size);
  }

  function sentiment(text) {
    const tokens = new Set(tokenize(text));
    let pos = 0, neg = 0;
    tokens.forEach(t => { if (POSITIVE_WORDS.has(t)) pos++; if (NEGATIVE_WORDS.has(t)) neg++; });
    if (pos > neg + 1) return "positive";
    if (neg > pos + 1) return "negative";
    return "neutral";
  }

  function scrub(text) {
    return String(text == null ? "" : text)
      .replace(/[\x00-\x1f\x7f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function classify(review) {
    const text = scrub(review.text);
    const rating = Number.parseInt(review.rating ?? 3, 10) || 3;
    const lower = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9%']+/g, " ").trim();
    const tokens = tokenize(text);
    const wc = tokens.length;
    const sent = sentiment(text);
    const flags = [];
    const add = (code, label, evidence, weight) => flags.push({ code, label, evidence, weight });

    const disclosure = lower.match(/(?:^|\b(?:this is|posting|writing|leaving|just) )(?:a |an |totally |obviously )*(?:fake|paid|bogus|sponsored) (?:product )?review\b/)
      || lower.match(/\bi (?:was |got |am being )?paid to (?:write|post|review|rate|give)\b/)
      || lower.match(/\bi(?: am|'m) a paid reviewer\b/)
      || lower.match(/\bi(?: have|'ve)? (?:never|didn't|did not|haven't) (?:even )?(?:buy|bought|use|used|tried|try|order|ordered) (?:this|it|the product)\b/)
      || lower.match(/\bi don't own (?:this|it)\b/);
    if (disclosure) add("DISCLOSURE", "Possible non-firsthand review", disclosure[0], 0.98);

    const counts = new Map();
    for (const word of tokens) {
      if (word.length >= 3 && !STOPWORDS.has(word)) counts.set(word, (counts.get(word) || 0) + 1);
    }
    for (const [word, count] of counts) {
      if (count >= 3 && count / wc >= 0.3) {
        add("REPETITION", "Repeated wording", `“${word.slice(0, 28)}” repeated ${count} times`, 0.92);
        break;
      }
    }

    const hits = PROMO_PHRASES.filter(p => ` ${lower} `.includes(` ${p} `));
    if (hits.length) add("PROMO_CTA", "Promotional call-to-action", hits.slice(0, 3).join(", "), 0.34);

    const excl = (text.match(/!/g) || []).length;
    if (excl >= 3) add("EXCLAMATION", "Excessive exclamation marks", `${excl} exclamation marks`, 0.12);
    const caps = (text.match(/\b[A-Z]{3,}\b/g) || []).length;
    if (caps >= 3 && caps / Math.max(wc, 1) > 0.25) add("ALL_CAPS", "Shouting / ALL-CAPS text", `${caps} uppercase words`, excl >= 3 ? 0 : 0.12);

    const generic = tokens.filter(t => GENERIC_WORDS.has(t)).length;
    const vague = generic >= 4 && generic / Math.max(wc, 1) > 0.35;
    if (vague)
      add("GENERIC", "Generic superlatives, lacking product detail", `${generic}/${wc} generic promotional tokens`, 0.20);

    if (wc < 8) add("SHORT", "Very short / low-information review", `${wc} words`, 0.10);

    if (rating >= 5 && sent === "negative")
      add("MISMATCH", "5-star rating with negative wording", `rating=${rating}, sentiment=${sent}`, 0.42);
    else if (rating <= 2 && sent === "positive")
      add("MISMATCH", "Low rating with positive promotional wording", `rating=${rating}, sentiment=${sent}`, 0.42);

    if ((rating === 1 || rating === 5) && wc < 20 && !flags.length)
      add("EXTREME_SHORT", "Extreme rating with little justification", `rating=${rating}, ${wc} words`, 0.08);

    const emphatic = excl >= 3 || flags.some(f => f.code === "ALL_CAPS");
    const pitch = hits.length >= 2 || (hits.length && (emphatic || vague)) || (vague && emphatic);
    const risk = Math.max(pitch ? 0.65 : 0, flags.reduce((s, f) => s + f.weight, 0));
    return {
      nlp_risk: Math.round(Math.min(1, risk) * 1000) / 1000,
      flags, sentiment: sent, word_count: wc, clean_text: text,
    };
  }

  return { scrub, tokenize, jaccard, sentiment, classify };
})();
