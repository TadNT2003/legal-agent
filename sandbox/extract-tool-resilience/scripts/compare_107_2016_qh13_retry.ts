// Compares the real parseDocumentBody() tree built from the original
// 107-2016-QH13 VLM transcript (line-wrap preserved, the buggy one — see
// docs/monitoring/document-node-parser-edge-cases.md #13) against the same
// document re-transcribed with the line-wrap-rejoin prompt fix
// (scripts/retry_107_2016_qh13.py).
import * as fs from 'fs';
import * as path from 'path';
import {
  parseDocumentBody,
  ParsedDocumentNode,
} from '../../../server/src/crawl/document-node.parser';

const oldPath = path.resolve(
  __dirname,
  '../outputs/VLM/107-2016-QH13_luat-thue-xuat-khau-thue-nhap-khau.txt',
);
const newPath = path.resolve(
  __dirname,
  '../outputs/VLM_retry/107-2016-QH13_luat-thue-xuat-khau-thue-nhap-khau.txt',
);

function summarize(nodes: ParsedDocumentNode[], depth = 0): string[] {
  const lines: string[] = [];
  for (const node of nodes) {
    const indent = '  '.repeat(depth);
    const headingPreview = node.heading ? ` — ${node.heading.slice(0, 70)}` : '';
    const textLen = node.textContent ? node.textContent.length : 0;
    lines.push(`${indent}${node.nodeType} ${node.label}${headingPreview} [textLen=${textLen}]`);
    lines.push(...summarize(node.children, depth + 1));
  }
  return lines;
}

function run(label: string, filePath: string) {
  console.log(`\n=== ${label}: ${filePath} ===`);
  if (!fs.existsSync(filePath)) {
    console.log('(file does not exist yet)');
    return;
  }
  const fullText = fs.readFileSync(filePath, 'utf-8');
  const roots = parseDocumentBody(fullText);
  for (const line of summarize(roots)) console.log(line);

  // Specifically check whether the false "Điều 6" duplicate and the
  // Điều 7-11 swallow-up are gone.
  const dieuLabels = new Set<string>();
  function collectDieu(nodes: ParsedDocumentNode[]) {
    for (const n of nodes) {
      if (n.nodeType === 'dieu') dieuLabels.add(n.label);
      collectDieu(n.children);
    }
  }
  collectDieu(roots);
  console.log(`\nĐiều nodes found: ${[...dieuLabels].join(', ')}`);

  function findPhuLuc(nodes: ParsedDocumentNode[]): ParsedDocumentNode[] {
    return nodes.flatMap((n) =>
      n.nodeType === 'phu_luc' ? [n] : findPhuLuc(n.children),
    );
  }
  const phuLucNodes = findPhuLuc(roots);
  for (const pl of phuLucNodes) {
    console.log(
      `phu_luc "${pl.label}" heading=${JSON.stringify(pl.heading)} textLen=${pl.textContent?.length ?? 0}`,
    );
  }
}

run('OLD (line-wrap preserved)', oldPath);
run('NEW (line-wrap rejoined)', newPath);
