// Small Node harness feeding a document-processor extraction result through the real
// parseDocumentBody() (server/src/crawl/document-node.parser.ts, compiled).
// Usage: node run_parser.js <fullTextFilePath>
// Requires `npm run build` to have run in server/ first (see the
// built_parser fixture in test_extract_endpoint.py).
const fs = require('fs');
const path = require('path');

const parserPath = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'server',
  'dist',
  'src',
  'crawl',
  'document-node.parser.js',
);
const { parseDocumentBody } = require(parserPath);

const fullTextPath = process.argv[2];
const fullText = fs.readFileSync(fullTextPath, 'utf-8');

const tree = parseDocumentBody(fullText);

function countByType(nodes, type) {
  let count = 0;
  for (const node of nodes) {
    if (node.nodeType === type) count += 1;
    count += countByType(node.children || [], type);
  }
  return count;
}

const dieuCount = countByType(tree, 'dieu');
const chuongCount = countByType(tree, 'chuong');

console.log(JSON.stringify({ dieuCount, chuongCount }));
