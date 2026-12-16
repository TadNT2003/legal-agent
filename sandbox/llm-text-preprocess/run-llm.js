// Asks an LLM for the join / notHeading decisions of every document in
// data/corpus.jsonl and stores them per document under out/<run>/.
// Resumable: a document whose stored inputHash + promptVersion match is skipped.
//
// usage: node run-llm.js --model softdream|qwen --run <name>
//          [--concurrency 4] [--limit N] [--only <citation,...>]
//          [--window 200] [--ctx 20]
const fs = require('fs');
const path = require('path');
const OpenAI = require('../../server/node_modules/openai').default;
const lib = require('./lib');

function args() {
  const a = process.argv.slice(2);
  const get = (k, d) => {
    const i = a.indexOf(`--${k}`);
    return i >= 0 ? a[i + 1] : d;
  };
  return {
    model: get('model'),
    run: get('run'),
    concurrency: Number(get('concurrency', 4)),
    limit: get('limit') ? Number(get('limit')) : Infinity,
    only: get('only') ? get('only').split(',') : null,
    window: Number(get('window', 200)),
    ctx: Number(get('ctx', 20)),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function askWindow(client, cfg, L, w) {
  let prompt = lib.buildPrompt(L, w);
  let lastError;
  const t0 = Date.now();
  const usage = { prompt: 0, completion: 0 };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await client.chat.completions.create({
        model: cfg.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: 6000,
        reasoning_effort: 'none',
      });
      usage.prompt += res.usage?.prompt_tokens ?? 0;
      usage.completion += res.usage?.completion_tokens ?? 0;
      const content = res.choices[0]?.message?.content ?? '';
      const parsed = lib.parseResponse(content, w, L);
      return { ...w, ...parsed, attempts: attempt, ms: Date.now() - t0, usage };
    } catch (e) {
      lastError = e;
      if (e instanceof lib.ResponseParseError) {
        prompt =
          lib.buildPrompt(L, w) +
          `\n\nLưu ý: câu trả lời trước không hợp lệ (${e.message}). Trả về đủ nhãn cho từng dòng, mỗi dòng một mục dạng \"chỉ_số nhãn\".`;
      } else {
        await sleep(2000 * attempt);
      }
    }
  }
  return { ...w, error: String(lastError?.message ?? lastError).slice(0, 300), attempts: 3, ms: Date.now() - t0, usage };
}

async function runDoc(client, cfg, opts, doc, outFile) {
  const L = lib.preclean(doc.original);
  const inputHash = lib.hashLines(L);
  if (fs.existsSync(outFile)) {
    const prev = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    if (prev.inputHash === inputHash && prev.promptVersion === lib.PROMPT_VERSION && !prev.fallbackReason) {
      return { skipped: true };
    }
  }
  const windows = lib.makeWindows(L.length, opts.window, opts.ctx);
  const results = [];
  for (const w of windows) results.push(await askWindow(client, cfg, L, w));
  const failed = results.filter((r) => r.error);
  const join = results.flatMap((r) => r.join ?? []).sort((a, b) => a - b);
  const notHeading = results.flatMap((r) => r.notHeading ?? []).sort((a, b) => a - b);
  const applied = lib.applyJoins(L, new Set(join));
  const fallbackReason = failed.length
    ? `${failed.length}/${windows.length} window(s) failed: ${failed[0].error}`
    : lib.contentPreserved(L, applied.lines)
      ? null
      : 'content check failed';
  const record = {
    id: doc.id,
    citation: doc.citation,
    model: cfg.model,
    promptVersion: lib.PROMPT_VERSION,
    inputHash,
    lines: L.length,
    window: opts.window,
    ctx: opts.ctx,
    join,
    notHeading,
    fallbackReason,
    windows: results.map(({ join: j, notHeading: h, ...rest }) => ({ ...rest, joins: j?.length ?? null, notHeadings: h?.length ?? null })),
  };
  fs.writeFileSync(outFile, JSON.stringify(record));
  return { record };
}

async function main() {
  const opts = args();
  if (!opts.model || !opts.run) throw new Error('need --model and --run');
  const cfg = lib.modelConfig(opts.model);
  const client = new OpenAI({ baseURL: cfg.baseURL, apiKey: cfg.apiKey || 'none', timeout: 300000, maxRetries: 2 });
  const outDir = path.join(__dirname, 'out', opts.run);
  fs.mkdirSync(outDir, { recursive: true });

  let docs = lib.loadCorpus();
  if (opts.only) docs = docs.filter((d) => opts.only.includes(d.citation));
  docs = docs.slice(0, opts.limit);
  console.log(`run ${opts.run}: model ${cfg.model}, ${docs.length} docs, concurrency ${opts.concurrency}`);

  let next = 0;
  let done = 0;
  const t0 = Date.now();
  const worker = async () => {
    while (next < docs.length) {
      const doc = docs[next++];
      const file = path.join(outDir, `${doc.id}.json`);
      try {
        const r = await runDoc(client, cfg, opts, doc, file);
        done += 1;
        if (r.skipped) continue;
        const rec = r.record;
        const ms = rec.windows.reduce((a, w) => a + w.ms, 0);
        console.log(
          `[${done}/${docs.length}] ${doc.citation}: ${rec.lines} lines, ${rec.windows.length} windows, ` +
            `${rec.join.length} joins, ${rec.notHeading.length} notHeading, ${(ms / 1000).toFixed(0)}s` +
            (rec.fallbackReason ? `, FALLBACK: ${rec.fallbackReason}` : '') +
            ` (elapsed ${((Date.now() - t0) / 60000).toFixed(1)} min)`,
        );
      } catch (e) {
        done += 1;
        console.log(`[${done}/${docs.length}] ${doc.citation}: ERROR ${e.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency }, worker));
  console.log(`done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
