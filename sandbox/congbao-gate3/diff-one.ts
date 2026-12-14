// Shows the heading lines behind node paths that only one parser produces.
// Run from server/: npx tsx ../sandbox/congbao-gate3/diff-one.ts <ft.jsonl> <citation>
import { readFileSync } from 'fs';
import * as oldP from './document-node.parser.old';
import * as newP from '../../server/src/crawl/document-node.parser';
const walk = (ns: any[], p = '', out = new Map<string, string>()) => { for (const n of ns) { const q = `${p}/${n.nodeType}${n.ordinal}`; out.set(q, `${n.label} | ${(n.heading ?? '').slice(0, 60)}`); walk(n.children ?? [], q, out); } return out; };
const d = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l.replace(/\\\\/g, '\\'))).find((x) => x.citation === process.argv[3]);
const a = walk(oldP.parseDocumentBody(d.fullText)), b = walk(newP.parseDocumentBody(d.fullText));
const onlyOld = [...a].filter(([k]) => !b.has(k)), onlyNew = [...b].filter(([k]) => !a.has(k));
console.log('only old:', onlyOld.length); onlyOld.filter(([k]) => !/khoan|diem/.test(k.split('/').pop()!)).slice(0, 8).forEach(([k, v]) => console.log('  ', k, '|', v));
console.log('only new:', onlyNew.length); onlyNew.filter(([k]) => !/khoan|diem/.test(k.split('/').pop()!)).slice(0, 8).forEach(([k, v]) => console.log('  ', k, '|', v));
