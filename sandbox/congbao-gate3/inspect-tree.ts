// Prints the top of the node tree the parser builds for a dumped text file.
// Run from server/: npx tsx ../sandbox/congbao-gate3/inspect-tree.ts <file>
import { readFileSync } from 'fs';
import { parseDocumentBody, countDieuNodes } from '../../server/src/crawl/document-node.parser';
const tree = parseDocumentBody(readFileSync(process.argv[2], 'utf8'));
const show = (ns: any[], d = 0) => { for (const n of ns.slice(0, 6)) { console.log(`${'  '.repeat(d)}${n.nodeType} ${n.ordinal ?? ''} | ${String(n.title ?? n.content ?? '').slice(0, 70).replace(/\n/g, ' ')}`); if (d < 2) show(n.children ?? [], d + 1); } if (ns.length > 6) console.log(`${'  '.repeat(d)}… +${ns.length - 6}`); };
console.log('dieu=', countDieuNodes(tree), 'top=', tree.length);
show(tree);
