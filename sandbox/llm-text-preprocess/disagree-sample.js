// Breaks a run's disagreements down by document region and prints a random
// sample of each kind for hand review.
// usage: node disagree-sample.js <run> [perKind=15] [seed=1]
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

const [run, perKindArg, seedArg] = process.argv.slice(2);
const perKind = Number(perKindArg ?? 15);
let seed = Number(seedArg ?? 1);
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

// Same body bounds as reflowHardWrappedLines: first "Căn cứ"/Điều/Chương/Phần
// line up to the first Phụ lục line.
const BODY_START = /^(?:Căn\s+cứ\b|(?:Điều|Chương|Phần)\s+[0-9IVXLCDM]+)/iu;
const PHU_LUC = /^Phụ\s+lục\b/iu;
const regions = new Map();
for (const doc of lib.loadCorpus()) {
  const L = lib.preclean(doc.original);
  let start = L.findIndex((l) => BODY_START.test(l));
  if (start < 0) start = L.length;
  let annex = L.findIndex((l, i) => i > start && PHU_LUC.test(l));
  if (annex < 0) annex = L.length;
  regions.set(doc.citation, { start, annex });
}
const regionOf = (c, i) => {
  const r = regions.get(c);
  return i < r.start ? 'head' : i < r.annex ? 'body' : 'annex';
};

const rows = fs
  .readFileSync(path.join(__dirname, 'out', run, 'disagreements.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const counts = {};
const byKey = {};
for (const r of rows) {
  const at = r.boundary !== undefined ? r.boundary + 1 : r.line;
  const key = `${r.kind}/${regionOf(r.citation, at)}`;
  counts[key] = (counts[key] ?? 0) + 1;
  (byKey[key] ??= []).push(r);
}
console.log(JSON.stringify(counts, null, 1));
for (const key of Object.keys(byKey).sort()) {
  if (!key.endsWith('/body')) continue;
  const list = byKey[key];
  const picks = [...list].sort(() => rand() - 0.5).slice(0, perKind);
  console.log(`\n===== ${key} (${list.length})`);
  for (const r of picks) {
    const at = r.boundary !== undefined ? r.boundary + 1 : r.line;
    console.log(`-- ${r.citation} @${at}`);
    for (const c of r.context) {
      const mark = c.startsWith(`[${at}]`) ? '>>' : '  ';
      console.log(`  ${mark} ${c.slice(0, 140)}`);
    }
  }
}
