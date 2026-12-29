#!/usr/bin/env node
// Bundles models/rag_kb.json into the extension's client-side RAG module.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const kb = fs.readFileSync(path.join(ROOT, 'models/rag_kb.json'), 'utf8');
const out = `// Auto-generated from models/rag_kb.json — client-side RAG knowledge base.\nconst RAVE_KB = ${kb};\nconst RAVE_FLAG_CITATIONS = ${JSON.stringify({
  PROMO_CTA: 'KB-03', EXCLAMATION: 'KB-03', ALL_CAPS: 'KB-03',
  DISCLOSURE: 'KB-11', REPETITION: 'KB-11',
  GENERIC: 'KB-04', SHORT: 'KB-04', EXTREME_SHORT: 'KB-05',
  MISMATCH: 'KB-05', CLUSTER: 'KB-01', BURST: 'KB-02', HANDLE: 'KB-07',
}, null, 2)};\n`;
fs.writeFileSync(path.join(ROOT, 'extension/engine/kb.js'), out);
console.log('Generated extension/engine/kb.js');
