// Auto-generated from models/rag_kb.json — client-side RAG knowledge base.
const RAVE_KB = [
  {
    "id": "KB-01",
    "title": "Duplicate & Near-Duplicate Review Text",
    "category": "Coordinated Fraud",
    "source": "Jindal & Liu (2008), Opinion Spam and Analysis",
    "text": "Identical or near-identical review text posted by multiple reviewer accounts for the same product is a strong indicator of a paid review farm or copy-paste campaign. Compare normalized token sets (Jaccard similarity) across reviewers and flag clusters sharing >0.75 similarity."
  },
  {
    "id": "KB-02",
    "title": "Temporal Burst Detection",
    "category": "Coordinated Fraud",
    "source": "Mukherjee et al. (2013), Fake Review Detection",
    "text": "A rapid burst of several high-rating reviews within a short window (for example, 4 or more reviews inside 30 minutes) is unusual for organic shopping behaviour and often signals coordinated posting or incentivized review campaigns."
  },
  {
    "id": "KB-03",
    "title": "Promotional Language & Call-To-Action",
    "category": "Linguistic Deception",
    "source": "Jindal & Liu (2008), Opinion Spam and Analysis",
    "text": "Marketing-style calls to action such as 'BUY NOW', 'LIMITED OFFER', '100% GUARANTEED', 'MUST BUY', combined with excessive exclamation marks and all-caps words, are typical of promotional spam rather than firsthand product experience."
  },
  {
    "id": "KB-04",
    "title": "Generic Superlatives Without Specific Detail",
    "category": "Linguistic Deception",
    "source": "Mukherjee et al. (2013), Fake Review Detection",
    "text": "Genuine reviews usually mention concrete attributes (battery life, fit, shipping, build quality). Reviews relying only on vague superlatives like 'BEST EVER' or 'AMAZING PRODUCT' with no specific usage details carry elevated linguistic risk."
  },
  {
    "id": "KB-05",
    "title": "Rating–Sentiment Mismatch",
    "category": "Linguistic Deception",
    "source": "RAVE heuristic rules",
    "text": "When a numeric star rating contradicts the sentiment of the text (for example a 1-star rating with overwhelmingly positive promotional wording, or a 5-star rating describing a defect), the review is likely mislabeled, sarcastic, or manipulated."
  },
  {
    "id": "KB-06",
    "title": "Bipartite Graph & Reviewer Clusters",
    "category": "Graph Analysis",
    "source": "Akoglu et al. (2015), Graph-Based Anomaly Detection",
    "text": "Model reviewers and products as a bipartite graph. Suspicious communities are revealed by dense connected components, repeated co-reviewing of the same products, and reviewers whose activity is concentrated in a narrow time window."
  },
  {
    "id": "KB-07",
    "title": "Reviewer Identifier Entropy & Suspicious Handles",
    "category": "Behavioural Signals",
    "source": "Mukherjee et al. (2013), Fake Review Detection",
    "text": "Throwaway-looking handles containing deal/coupon/saver keywords or long digit suffixes, especially when created together with burst activity, correlate with synthetic reviewer accounts. Reviewer IDs are hashed locally to protect privacy."
  },
  {
    "id": "KB-08",
    "title": "Weighted Trust Score Aggregation",
    "category": "Scoring Model",
    "source": "RAVE MVP design",
    "text": "RAVE combines a linguistic risk score (55% weight) and a graph/behavioural risk score (45% weight) into a combined risk value in [0,1]. The product trust score is round(100 * (1 - combined_risk)): 75-100 Trusted, 50-74 Caution, 0-49 Suspicious."
  },
  {
    "id": "KB-09",
    "title": "Evidence-Grounded Explanation (RAG)",
    "category": "Explainability",
    "source": "Lewis et al. (2020), Retrieval-Augmented Generation",
    "text": "Every verdict must cite retrieved knowledge-base evidence corresponding to the triggered flags, rather than emitting an unsupported score. RAVE retrieves the top matching evidence chunks and renders a human-readable explanation with explicit citations."
  },
  {
    "id": "KB-10",
    "title": "Privacy-Preserving Purchase Verification",
    "category": "Zero-Knowledge Proof",
    "source": "Groth (2016), Groth16 zk-SNARKs",
    "text": "A commitment-based Groth16 proof lets a buyer prove knowledge of a valid order commitment without disclosing the Order ID to the server or blockchain. A deterministic nullifier prevents double-minting of the soulbound badge while preserving buyer privacy."
  },
  {
    "id": "KB-11",
    "title": "Firsthand Experience & Repetitive Spam",
    "category": "Linguistic Deception",
    "source": "RAVE demo rules",
    "text": "A disclosure of a paid or fake review, a statement that the reviewer never used the item, or repeated words dominating a short review can be suspicious even without a group of accounts. A purchase badge confirms an order, not the accuracy of the review."
  }
]
;
const RAVE_FLAG_CITATIONS = {
  "PROMO_CTA": "KB-03",
  "EXCLAMATION": "KB-03",
  "ALL_CAPS": "KB-03",
  "DISCLOSURE": "KB-11",
  "REPETITION": "KB-11",
  "GENERIC": "KB-04",
  "SHORT": "KB-04",
  "EXTREME_SHORT": "KB-05",
  "MISMATCH": "KB-05",
  "CLUSTER": "KB-01",
  "BURST": "KB-02",
  "HANDLE": "KB-07"
};
