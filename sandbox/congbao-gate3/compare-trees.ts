// Parses every stored fullText with the pre-§34 parser and the current one
// and reports documents whose node tree differs.
// Run from server/: npx tsx ../sandbox/congbao-gate3/compare-trees.ts <ft.jsonl>
// (ft.jsonl: one {id,citation,source,fullText} object per line, from psql \copy.)
// document-node.parser.old.ts is the parser before the §34 fix, not committed:
//   git show 3f0cef5:server/src/crawl/document-node.parser.ts > document-node.parser.old.ts
// then point its one import at ../../server/src/text-normalization/legal-text-normalizer.
import { readFileSync } from 'fs';
import * as oldP from './document-node.parser.old';
import * as newP from '../../server/src/crawl/document-node.parser';
const paths = (ns: any[], p = ''): string[] => ns.flatMap((n) => { const q = `${p}/${n.nodeType}${n.ordinal}`; return [q, ...paths(n.children ?? [], q)]; });
let changed = 0;
for (const line of readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  const d = JSON.parse(line.replace(/\\\\/g, '\\'));
  const a = oldP.parseDocumentBody(d.fullText), b = newP.parseDocumentBody(d.fullText);
  const pa = paths(a), pb = paths(b);
  if (pa.join('|') === pb.join('|')) continue;
  changed++;
  console.log(`${d.citation}\t${d.source}\tnodes ${pa.length}->${pb.length}\tdieu ${oldP.countDieuNodes(a)}->${newP.countDieuNodes(b)}\troot ${a.map((n: any) => n.nodeType + n.ordinal).slice(0, 3).join(',')} -> ${b.map((n: any) => n.nodeType + n.ordinal).slice(0, 3).join(',')}`);
}
console.log('changed docs:', changed);
