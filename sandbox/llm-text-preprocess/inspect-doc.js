// Prints the body Điều ordinals (and Phụ lục headings) of one document under
// the rules and under an LLM run. usage: node inspect-doc.js <run> <citation>
const fs = require('fs');
const path = require('path');
const lib = require('./lib');
const [run, citation] = process.argv.slice(2);
const doc = lib.loadCorpus().find((d) => d.citation === citation);
const rec = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', run, `${doc.id}.json`), 'utf8'));
const L = lib.preclean(doc.original);
const applied = lib.applyJoins(L, new Set(rec.join));
const veto = new Set(rec.notHeading);
const vetoLines = applied.lines.filter((_, k) => veto.has(applied.starts[k]));
const show = (name, tree) => {
  const out = [];
  const walk = (nodes, annex) => {
    for (const n of nodes) {
      if (n.nodeType === 'phu_luc') out.push(`[PL ${n.ordinal}${n.heading ? ' ' + n.heading.slice(0, 30) : ''}]`);
      else if (n.nodeType === 'dieu' && !annex) out.push(n.ordinal);
      else if (n.nodeType === 'chuong' && !annex) out.push(`C${n.ordinal}`);
      walk(n.children, annex || n.nodeType === 'phu_luc');
    }
  };
  walk(tree, false);
  console.log(`${name}: ${out.join(' ')}`);
};
show('rules', lib.parseRules(doc.original));
show('llm  ', lib.parseWithDecisions(applied.lines, vetoLines, 'replace'));
console.log('notHeading lines:');
for (const i of rec.notHeading) console.log(`  [${i}] ${L[i].slice(0, 120)}`);
