// Re-fetches congbao text for the given citations inside the server container
// (which has Playwright) and writes each text plus the trial-parse Điều count.
//   docker cp dump-congbao-text.js test-legal-agent-server:/tmp/
//   docker exec -w /app test-legal-agent-server node /tmp/dump-congbao-text.js /tmp/out <citation>...
const fs = require('fs');
const D = '/app/dist/src/crawl/';
const { CongbaoListingClientService } = require(D + 'congbao-listing-client.service');
const { CongbaoDiscoveryService } = require(D + 'congbao-discovery.service');
const { CongbaoClientService } = require(D + 'congbao-client.service');
const { countDieuNodes, parseDocumentBody } = require(D + 'document-node.parser');
const [, , outDir, ...citations] = process.argv;
const cfg = { vbplBaseUrl: 'https://vbpl.vn', congbaoBaseUrl: 'https://congbao.chinhphu.vn', maxTier: 9, requestDelayMs: 1000, headless: true, browserRecycleInterval: 50 };
(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const discovery = new CongbaoDiscoveryService(new CongbaoListingClientService(cfg));
  const client = new CongbaoClientService(cfg);
  try {
    for (const c of citations) {
      try {
        const url = await discovery.resolveCitationUrl(c);
        if (!url) { console.log(`${c}\tNOT FOUND`); continue; }
        const page = await client.fetchDocumentPage(url);
        const text = page.fullText ?? '';
        const n = countDieuNodes(parseDocumentBody(text));
        const slug = c.replace(/\//g, '_');
        fs.writeFileSync(`${outDir}/${slug}.txt`, text);
        if (page.textNormalization) fs.writeFileSync(`${outDir}/${slug}.raw.txt`, page.textNormalization.originalText);
        console.log(`RESULT ${c}\t${page.extractionMethod}\tchars=${text.length}\tdieu=${n}\t${url}\t${JSON.stringify(page.attachmentFileUrls.map(u=>u.slice(-40)))}`);
      } catch (e) { console.log(`RESULT ${c}\tERROR ${e.message}`); }
    }
  } finally { await client.onModuleDestroy(); }
})();
