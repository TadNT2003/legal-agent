// Compares LLM runs with the rule-based normalizer on the corpus
// (docs/proposal/llm-text-preprocessing.md §6).
//
// usage: node evaluate.js <run> [<run2>]   — run2: a repeat of run, for stability
// Writes out/<run>/eval.json and out/<run>/disagreements.jsonl.
const fs = require('fs');
const path = require('path');
const lib = require('./lib');
const ocr = require('./data/ocr-1212-dieu.json');

function loadRun(run) {
  const dir = path.join(__dirname, 'out', run);
  const byId = new Map();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'eval.json') continue;
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    byId.set(r.id, r);
  }
  return { dir, byId };
}

function context(L, from, to) {
  const out = [];
  for (let i = Math.max(0, from); i <= Math.min(L.length - 1, to); i++) out.push(`[${i}] ${L[i]}`);
  return out;
}

function main() {
  const [runName, run2Name] = process.argv.slice(2);
  const run = loadRun(runName);
  const run2 = run2Name ? loadRun(run2Name) : null;
  const disagreeFile = path.join(run.dir, 'disagreements.jsonl');
  const disagree = fs.createWriteStream(disagreeFile);

  const variants = ['rules', 'llm', 'llmOr', 'guard', 'safe'];
  const agg = Object.fromEntries(
    variants.map((v) => [v, { docs: 0, continuous: 0, headingsOk: 0, chuong: 0, muc: 0, flagged: 0, ocrTotal: 0, ocrEqual: 0, khoan: 0, diem: 0, fewerKhoanDiem: 0 }]),
  );
  const boundary = { total: 0, bothJoin: 0, bothBreak: 0, llmOnlyJoin: 0, ruleOnlyJoin: 0, llmJoinOntoUnitMarker: 0 };
  const heading = { total: 0, agree: 0, llmOnlyNot: 0, ruleOnlyNot: 0 };
  const stability = { docs: 0, boundaries: 0, sameBoundary: 0, headingLines: 0, sameHeading: 0 };
  const cost = { windows: 0, retried: 0, ms: 0, prompt: 0, completion: 0 };
  const perDoc = [];
  let fallbacks = 0;

  for (const doc of lib.loadCorpus()) {
    const rec = run.byId.get(doc.id);
    if (!rec) continue;
    const L = lib.preclean(doc.original);
    if (lib.hashLines(L) !== rec.inputHash) throw new Error(`${doc.citation}: input changed since the run`);
    for (const w of rec.windows) {
      cost.windows += 1;
      if (w.attempts > 1) cost.retried += 1;
      cost.ms += w.ms;
      cost.prompt += w.usage?.prompt ?? 0;
      cost.completion += w.usage?.completion ?? 0;
    }

    const rule = lib.ruleNotHeading(L);
    const llmJoins = new Set(rec.join);
    const applied = lib.applyJoins(L, llmJoins);
    const vetoIdx = new Set(rec.notHeading);
    const vetoLines = applied.lines.filter((_, k) => vetoIdx.has(applied.starts[k]));

    const stats = { rules: lib.treeStats(lib.parseRules(doc.original)) };
    if (rec.fallbackReason) {
      fallbacks += 1;
      stats.llm = stats.rules;
      stats.llmOr = stats.rules;
      stats.guard = stats.rules;
      stats.safe = stats.rules;
    } else {
      stats.llm = lib.treeStats(lib.parseWithDecisions(applied.lines, vetoLines, 'replace'));
      stats.llmOr = lib.treeStats(lib.parseWithDecisions(applied.lines, vetoLines, 'or'));
      // guard: the LLM's decisions, minus any join onto a "1."/"a)" line.
      const guarded = lib.applyJoins(L, lib.guardJoins(L, llmJoins));
      const guardVeto = guarded.lines.filter((_, k) => vetoIdx.has(guarded.starts[k]));
      stats.guard = lib.treeStats(lib.parseWithDecisions(guarded.lines, guardVeto, 'replace'));
      // safe: guard, but keep the rules' tree when the rules already give continuous, unflagged
      // Điều / Chương / Mục sequences and guard either breaks one or has fewer headings at any
      // of those levels (a dropped last Chương/Mục keeps the sequence continuous).
      const clean = (t) => t.continuous && t.headingsContinuous && !t.anomalies.length;
      const r = stats.rules;
      const g = stats.guard;
      const guardOk = clean(g) && g.dieu >= r.dieu && g.chuong >= r.chuong && g.muc >= r.muc;
      stats.safe = clean(r) && !guardOk ? r : g;
    }
    for (const v of variants) {
      const a = agg[v];
      a.docs += 1;
      if (stats[v].continuous) a.continuous += 1;
      if (stats[v].headingsContinuous) a.headingsOk += 1;
      a.chuong += stats[v].chuong;
      a.muc += stats[v].muc;
      if (stats[v].anomalies.length) a.flagged += 1;
      a.khoan += stats[v].khoan;
      a.diem += stats[v].diem;
      if (stats[v].khoan + stats[v].diem < stats.rules.khoan + stats.rules.diem) a.fewerKhoanDiem += 1;
      if (ocr[doc.citation] !== undefined) {
        a.ocrTotal += 1;
        if (ocr[doc.citation] === stats[v].dieu) a.ocrEqual += 1;
      }
    }
    perDoc.push({
      citation: doc.citation,
      ocr: ocr[doc.citation] ?? null,
      fallback: rec.fallbackReason,
      ...Object.fromEntries(
        variants.map((v) => [v, { dieu: stats[v].dieu, continuous: stats[v].continuous, chuong: stats[v].chuong, muc: stats[v].muc, headingsContinuous: stats[v].headingsContinuous, phuLuc: stats[v].phuLuc, khoan: stats[v].khoan, diem: stats[v].diem, anomalies: stats[v].anomalies }]),
      ),
    });

    if (rec.fallbackReason) continue;
    // Boundary-level agreement.
    for (let i = 0; i < L.length - 1; i++) {
      const l = llmJoins.has(i);
      const r = rule.joins.has(i);
      boundary.total += 1;
      if (l && r) boundary.bothJoin += 1;
      else if (!l && !r) boundary.bothBreak += 1;
      else {
        if (l) boundary.llmOnlyJoin += 1;
        else boundary.ruleOnlyJoin += 1;
        if (l && lib.UNIT_MARKER_LINE.test(L[i + 1])) boundary.llmJoinOntoUnitMarker += 1;
        disagree.write(
          JSON.stringify({ citation: doc.citation, kind: l ? 'llm-join' : 'rule-join', boundary: i, context: context(L, i - 2, i + 3) }) + '\n',
        );
      }
    }
    // Heading-candidate agreement (joined into the previous line counts as not-a-heading).
    for (const [i, ruleNot] of rule.notHeading) {
      const llmNot = llmJoins.has(i - 1) || vetoIdx.has(i);
      heading.total += 1;
      if (llmNot === ruleNot) heading.agree += 1;
      else {
        if (llmNot) heading.llmOnlyNot += 1;
        else heading.ruleOnlyNot += 1;
        disagree.write(
          JSON.stringify({ citation: doc.citation, kind: llmNot ? 'llm-not-heading' : 'rule-not-heading', line: i, context: context(L, i - 2, i + 2) }) + '\n',
        );
      }
    }
    // Run-to-run stability.
    const rec2 = run2?.byId.get(doc.id);
    if (rec2 && !rec2.fallbackReason) {
      const j2 = new Set(rec2.join);
      const h2 = new Set(rec2.notHeading);
      stability.docs += 1;
      for (let i = 0; i < L.length - 1; i++) {
        stability.boundaries += 1;
        if (llmJoins.has(i) === j2.has(i)) stability.sameBoundary += 1;
      }
      for (const i of rule.notHeading.keys()) {
        stability.headingLines += 1;
        if ((llmJoins.has(i - 1) || vetoIdx.has(i)) === (j2.has(i - 1) || h2.has(i))) stability.sameHeading += 1;
      }
    }
  }
  disagree.end();

  const changed = perDoc.filter((d) => ['llm', 'guard', 'safe'].some((v) => d[v].dieu !== d.rules.dieu || d[v].continuous !== d.rules.continuous || d[v].chuong !== d.rules.chuong || d[v].muc !== d.rules.muc || d[v].anomalies.length !== d.rules.anomalies.length));
  const kdLoss = perDoc
    .map((d) => ({ citation: d.citation, rules: d.rules.khoan + d.rules.diem, llm: d.llm.khoan + d.llm.diem }))
    .filter((d) => d.llm !== d.rules)
    .sort((x, y) => x.llm - x.rules - (y.llm - y.rules));
  const result = { run: runName, run2: run2Name ?? null, fallbacks, agg, boundary, heading, stability: run2 ? stability : null, cost, changed, perDoc };
  fs.writeFileSync(path.join(run.dir, 'eval.json'), JSON.stringify(result, null, 1));

  const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(2)}%` : '-');
  console.log(`run ${runName}${run2Name ? ` (stability vs ${run2Name})` : ''}: ${perDoc.length} docs, ${fallbacks} fallback`);
  for (const v of variants) {
    const a = agg[v];
    console.log(`  ${v.padEnd(6)} continuous ${a.continuous}/${a.docs}  Chương/Mục seq ${a.headingsOk}/${a.docs} (${a.chuong}/${a.muc})  flagged ${a.flagged}  OCR-equal ${a.ocrEqual}/${a.ocrTotal}  khoản ${a.khoan}  điểm ${a.diem}  docs with fewer khoản+điểm than rules ${a.fewerKhoanDiem}`);
  }
  console.log(
    `  boundaries ${boundary.total}: agree ${pct(boundary.bothJoin + boundary.bothBreak, boundary.total)} ` +
      `(both join ${boundary.bothJoin}, both break ${boundary.bothBreak}, llm-only join ${boundary.llmOnlyJoin} [onto a "1."/"a)" line: ${boundary.llmJoinOntoUnitMarker}], rule-only join ${boundary.ruleOnlyJoin})`,
  );
  console.log(`  heading candidates ${heading.total}: agree ${heading.agree}, llm-only not-heading ${heading.llmOnlyNot}, rule-only not-heading ${heading.ruleOnlyNot}`);
  if (run2) {
    console.log(
      `  stability (${stability.docs} docs): boundaries ${pct(stability.sameBoundary, stability.boundaries)}, heading candidates ${pct(stability.sameHeading, stability.headingLines)}`,
    );
  }
  console.log(
    `  cost: ${cost.windows} windows (${cost.retried} retried), ${(cost.ms / 60000).toFixed(1)} LLM-min, ` +
      `${cost.prompt} prompt + ${cost.completion} completion tokens`,
  );
  console.log(`  docs whose tree differs from rules: ${changed.length}`);
  for (const d of changed) {
    console.log(
      `    ${d.citation}: Điều rules ${d.rules.dieu}${d.rules.continuous ? '' : '*'} → llm ${d.llm.dieu}${d.llm.continuous ? '' : '*'} / llmOr ${d.llmOr.dieu}${d.llmOr.continuous ? '' : '*'}` +
        ` / guard ${d.guard.dieu}${d.guard.continuous ? '' : '*'} / safe ${d.safe.dieu}${d.safe.continuous ? '' : '*'}` +
        `; Chương/Mục rules ${d.rules.chuong}/${d.rules.muc}${d.rules.headingsContinuous ? '' : '*'} → guard ${d.guard.chuong}/${d.guard.muc}${d.guard.headingsContinuous ? '' : '*'} / safe ${d.safe.chuong}/${d.safe.muc}${d.safe.headingsContinuous ? '' : '*'}` +
        ` (OCR ${d.ocr ?? '-'}; flags ${d.rules.anomalies.length}→${d.llm.anomalies.length}/${d.llmOr.anomalies.length}/${d.guard.anomalies.length}/${d.safe.anomalies.length})`,
    );
  }
  console.log(`  khoản+điểm differs from rules in ${kdLoss.length} docs; largest drops: ${kdLoss.slice(0, 8).map((d) => `${d.citation} ${d.rules}→${d.llm}`).join(', ')}`);
  console.log(`  disagreements: ${disagreeFile}`);
}

main();
