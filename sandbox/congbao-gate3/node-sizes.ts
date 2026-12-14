// Prints every node's path, child count and content length for a dumped text.
// Run from server/: npx tsx ../sandbox/congbao-gate3/node-sizes.ts <file>
import { readFileSync } from 'fs';
import { parseDocumentBody } from '../../server/src/crawl/document-node.parser';
const walk = (ns: any[], p: string) => { for (const n of ns) { const path = `${p}/${n.nodeType}:${n.ordinal}`; if (!['khoan', 'diem'].includes(n.nodeType)) console.log(path, 'children=', (n.children ?? []).length, 'content=', (n.textContent ?? '').length); walk(n.children ?? [], path); } };
walk(parseDocumentBody(readFileSync(process.argv[2], 'utf8')), '');
