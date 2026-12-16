// Checks the sandbox's plumbing against the real server code, and prints the
// rule-based baseline on this corpus. Run before any LLM call.
// usage: node self-check.js
const lib = require('./lib');
const N = require('../../server/dist/src/text-normalization/legal-text-normalizer.js');
const ocr = require('./data/ocr-1212-dieu.json');

let ok = 0;
const fails = [];
const base = { docs: 0, continuous: 0, flagged: 0, ocrTotal: 0, ocrEqual: 0, lines: 0, boundaries: 0, ruleJoins: 0 };
for (const doc of lib.loadCorpus()) {
  const L = lib.preclean(doc.original);
  const expected = N.normalizeLegalText(doc.original, 'congbao-pdf').lines;
  const rule = lib.ruleLines(L);
  const problems = [];
  if (rule.join('\n') !== expected.join('\n')) problems.push('preclean+rules differ from normalizeLegalText');
  let joins;
  try {
    joins = lib.joinsFromOutput(L, rule);
  } catch (e) {
    problems.push(e.message);
  }
  if (joins) {
    const applied = lib.applyJoins(L, joins).lines;
    if (!lib.contentPreserved(L, applied)) problems.push('applyJoins changed content');
    const viaPatch = lib.treeStats(lib.parseWithDecisions(rule, [], 'or'));
    const real = lib.treeStats(lib.parseRules(doc.original));
    if (JSON.stringify(viaPatch) !== JSON.stringify(real)) problems.push('patched parse differs from real parse');
    base.docs += 1;
    base.lines += L.length;
    base.boundaries += L.length - 1;
    base.ruleJoins += joins.size;
    if (real.continuous) base.continuous += 1;
    if (real.anomalies.length) base.flagged += 1;
    if (ocr[doc.citation] !== undefined) {
      base.ocrTotal += 1;
      if (ocr[doc.citation] === real.dieu) base.ocrEqual += 1;
    }
  }
  if (problems.length) fails.push(`${doc.citation}: ${problems.join('; ')}`);
  else ok += 1;
}
console.log(`plumbing ok on ${ok} docs, ${fails.length} failures`);
for (const f of fails) console.log('  ' + f);
console.log('rule baseline:', JSON.stringify(base));
