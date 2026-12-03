const fs = require('fs');

const catalogPath = process.argv[2];
const existingCitationsPath = process.argv[3];
const outCsvPath = process.argv[4];
const TOTAL = 200;
const TIERS = [2, 3, 5, 6];
// Round 2 (2026-09-22) — different seed from round 1's
// 'stage-abc-eval-2026-09-21' so this pass draws a fresh sample rather than
// re-selecting (round 1's own citations are excluded via existingCitations
// anyway, since they're now in the DB, but a distinct seed keeps the two
// rounds' *unresolved* fringe from being suspiciously identical too).
const SEED = 'stage-abc-eval-round2-2026-09-22';

// Deterministic seeded PRNG (mulberry32) + Fisher-Yates shuffle, same
// reproducibility convention as round 1 and prior stratified evaluations.
function hashSeed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seededShuffle(arr, seedStr) {
  const seedGen = hashSeed(seedStr);
  const rand = mulberry32(seedGen());
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8'));
const existing = new Set(
  fs.readFileSync(existingCitationsPath, 'utf-8').split('\n').map((s) => s.trim()).filter(Boolean),
);

const byTier = {};
for (const tier of TIERS) byTier[tier] = [];
for (const doc of catalog) {
  if (!TIERS.includes(doc.tier)) continue;
  if (existing.has(doc.citation)) continue;
  byTier[doc.tier].push(doc);
}

const poolSizes = TIERS.map((t) => byTier[t].length);
const totalPool = poolSizes.reduce((a, b) => a + b, 0);
console.log('Remaining pool per tier (catalog minus already-in-DB, 584 rows):');
for (const t of TIERS) console.log(`  tier ${t}: ${byTier[t].length}`);
console.log(`  total pool: ${totalPool}`);

const raw = TIERS.map((t) => (byTier[t].length / totalPool) * TOTAL);
const floors = raw.map(Math.floor);
let allocated = floors.reduce((a, b) => a + b, 0);
const remainders = raw.map((v, i) => ({ i, frac: v - floors[i] })).sort((a, b) => b.frac - a.frac);
let idx = 0;
while (allocated < TOTAL) {
  floors[remainders[idx % remainders.length].i] += 1;
  allocated++;
  idx++;
}
const allocation = {};
TIERS.forEach((t, i) => (allocation[t] = floors[i]));
console.log('Allocation (proportional, largest-remainder rounding):', allocation);

const selected = [];
for (const t of TIERS) {
  const shuffled = seededShuffle(byTier[t], `${SEED}-tier${t}`);
  const picked = shuffled.slice(0, allocation[t]);
  selected.push(...picked);
}

const header = 'citation,issuing_year,issuing_body,tier';
const rows = selected.map(
  (d) => `"${d.citation}",${d.issuing_year},"${d.issuing_body}",${d.tier}`,
);
fs.writeFileSync(outCsvPath, [header, ...rows].join('\n') + '\n', 'utf-8');
console.log(`Wrote ${selected.length} candidates to ${outCsvPath}`);
