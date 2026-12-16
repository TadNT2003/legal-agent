// Shared pieces of the LLM text-preprocessing sandbox
// (docs/proposal/llm-text-preprocessing.md §6).
//
// Uses the server's compiled normalizer and parser (server/dist, run
// `npm run build` in server/ first). The parser calls normalizeLegalText and
// isInlineUnitReference through the normalizer's exports object, so the LLM
// variants swap those two exports for the duration of one parse — no server
// change needed for the sandbox.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const N = require('../../server/dist/src/text-normalization/legal-text-normalizer.js');
const P = require('../../server/dist/src/crawl/document-node.parser.js');

const ORIG = {
  normalizeLegalText: N.normalizeLegalText,
  isInlineUnitReference: N.isInlineUnitReference,
};

const PROMPT_VERSION = 3;

// ---------------------------------------------------------------- corpus

function readJsonl(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

function loadCorpus() {
  return readJsonl(path.join(__dirname, 'data', 'corpus.jsonl'));
}

/**
 * The deterministic steps of normalizeLegalText(…, 'congbao-pdf') that run
 * before any line joining: doubled-apostrophe quotes, NFC, trim, the congbao
 * running header, blank lines. Its output L is what the LLM sees.
 */
function preclean(original) {
  const text = original.replace(/''/g, '"').normalize('NFC');
  const raw = text.split(/\r?\n/).map((l) => l.trim());
  return N.stripCongbaoRunningHeaders(raw).lines.filter((l) => l.length > 0);
}

function hashLines(L) {
  return crypto.createHash('sha256').update(L.join('\n')).digest('hex');
}

// ---------------------------------------------------------------- decisions

/** The rule-based joins (§31/§36 + reflow) applied to L, as in the congbao-pdf profile. */
function ruleLines(L) {
  return N.reflowHardWrappedLines(N.joinWrappedReferences(L).lines).lines;
}

/**
 * Recovers which boundaries of L were joined to produce `out`, where every
 * join is `${previous} ${line}` (true of both rule steps). Boundary i joins
 * L[i] and L[i+1].
 */
function joinsFromOutput(L, out) {
  const joins = new Set();
  let i = 0;
  for (const line of out) {
    let acc = L[i];
    while (acc !== line) {
      if (i + 1 >= L.length || acc.length >= line.length) {
        throw new Error(`cannot map output line back to input near L[${i}]`);
      }
      joins.add(i);
      i += 1;
      acc = `${acc} ${L[i]}`;
    }
    i += 1;
  }
  if (i !== L.length) throw new Error(`mapped ${i} of ${L.length} input lines`);
  return joins;
}

/**
 * Applies join decisions to L. Inside a joined line, tabs become spaces: the
 * PDF text layer writes a tab between the words of a fully-justified line,
 * and the parser reads any tabbed line as a flattened table row. Whitespace
 * only, so the content check still holds.
 */
function applyJoins(L, joins) {
  const out = [];
  const starts = [];
  let seg = [L[0]];
  let start = 0;
  const flush = () => {
    out.push(seg.length > 1 ? seg.map((s) => s.replace(/\t/g, ' ')).join(' ') : seg[0]);
    starts.push(start);
  };
  for (let i = 0; i < L.length - 1; i++) {
    if (joins.has(i)) {
      seg.push(L[i + 1]);
    } else {
      flush();
      seg = [L[i + 1]];
      start = i + 1;
    }
  }
  flush();
  return { lines: out, starts };
}

/** Drops every join onto a Khoản/Điểm marker line (UNIT_MARKER_LINE). */
function guardJoins(L, joins) {
  return new Set([...joins].filter((i) => !UNIT_MARKER_LINE.test(L[i + 1])));
}

function contentPreserved(L, lines) {
  const strip = (s) => s.replace(/\s+/g, '');
  return strip(L.join('')) === strip(lines.join(''));
}

/**
 * A Khoản ("1.") or Điểm ("a)") start, optionally opening a quoted amendment ("“c) …", "“Điều 5."):
 * joining such a line onto the previous one is almost always wrong, and joining a quote opener
 * also hides the quoted block from the parser (14/2022/NĐ-CP khoản 16).
 */
const UNIT_MARKER_LINE = /^(?:["“]\s*)?(?:\d{1,3}\.|[a-zđ]\))\s|^["“]\s*Điều\s+\d/u;

const HEADING_CANDIDATE =
  /^(?:Điều|Chương|Mục|Phần|Tiểu\s+mục)\s+[0-9IVXLCDM]+|^Phụ\s+lục\b/iu;

/**
 * Per heading-candidate line of L: does this side treat it as "not a
 * heading"? Joined into the previous line counts as not-a-heading too.
 */
function ruleNotHeading(L) {
  const out = ruleLines(L);
  const joins = joinsFromOutput(L, out);
  const res = new Map();
  let k = -1;
  for (let i = 0; i < L.length; i++) {
    const isStart = i === 0 || !joins.has(i - 1);
    if (isStart) k += 1;
    if (!HEADING_CANDIDATE.test(L[i])) continue;
    res.set(i, !isStart || ORIG.isInlineUnitReference(out[k], out[k - 1]));
  }
  return { joins, notHeading: res, lines: out };
}

// ---------------------------------------------------------------- parsing

function parseRules(original) {
  return P.parseDocumentBody(ORIG.normalizeLegalText(original, 'congbao-pdf').text);
}

/**
 * Parses already-joined lines with the heading veto replaced by `veto`
 * (mode 'replace') or OR-ed with the rule's own (mode 'or').
 */
function parseWithDecisions(lines, vetoLines, mode = 'replace') {
  const veto = new Set(vetoLines);
  N.normalizeLegalText = (text) => ({ text, lines: text.split('\n'), applied: {} });
  N.isInlineUnitReference =
    mode === 'or'
      ? (line, previous) => veto.has(line) || ORIG.isInlineUnitReference(line, previous)
      : (line) => veto.has(line);
  try {
    return P.parseDocumentBody(lines.join('\n'));
  } finally {
    N.normalizeLegalText = ORIG.normalizeLegalText;
    N.isInlineUnitReference = ORIG.isInlineUnitReference;
  }
}

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
function ordinalValue(o) {
  const s = String(o ?? '').toUpperCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (!/^[IVXLCDM]+$/.test(s)) return NaN;
  let v = 0;
  for (let i = 0; i < s.length; i++) {
    const a = ROMAN[s[i]];
    const b = ROMAN[s[i + 1]] ?? 0;
    v += a < b ? -a : a;
  }
  return v;
}
const isSeq = (ords) => ords.every((o, i) => ordinalValue(o) === i + 1);

function treeStats(tree) {
  const dieu = [];
  const chuong = [];
  const mucRuns = []; // Mục ordinals, one list per parent
  let phuLuc = 0;
  let khoan = 0;
  let diem = 0;
  const walk = (nodes, inAnnex) => {
    const muc = [];
    for (const n of nodes) {
      if (n.nodeType === 'phu_luc') phuLuc += 1;
      if (n.nodeType === 'khoan') khoan += 1;
      if (n.nodeType === 'diem') diem += 1;
      const annex = inAnnex || n.nodeType === 'phu_luc';
      if (!annex && n.nodeType === 'dieu') dieu.push(n.ordinal);
      if (!annex && n.nodeType === 'chuong') chuong.push(n.ordinal);
      if (!annex && n.nodeType === 'muc') muc.push(n.ordinal);
      walk(n.children, annex);
    }
    if (muc.length) mucRuns.push(muc);
  };
  walk(tree, false);
  const continuous = dieu.length > 0 && dieu.every((o, i) => o === String(i + 1));
  // Chương I..N and, under each parent, Mục 1..N: the higher headings an LLM can also drop.
  const headingsContinuous = isSeq(chuong) && mucRuns.every(isSeq);
  return {
    dieu: dieu.length,
    continuous,
    chuong: chuong.length,
    muc: mucRuns.reduce((a, r) => a + r.length, 0),
    headingsContinuous,
    phuLuc,
    khoan,
    diem,
    anomalies: P.detectStructureAnomalies(tree),
  };
}

// ---------------------------------------------------------------- windows + prompt

/**
 * Boundary i (L[i] | L[i+1]) and line i+1 are decided by the window whose
 * decide range [from, to) holds i; each window also shows `ctx` lines of
 * context on both sides.
 */
function makeWindows(n, size, ctx) {
  const step = size - 2 * ctx;
  const out = [];
  for (let from = 0; from < n - 1; from += step) {
    const to = Math.min(from + step, n - 1);
    out.push({ from, to, showFrom: Math.max(0, from - ctx), showTo: Math.min(n, to + 1 + ctx) });
  }
  return out;
}

const MAX_SHOWN_CHARS = 400;

function buildPrompt(L, w) {
  const shown = [];
  for (let i = w.showFrom; i < w.showTo; i++) {
    let text = L[i].replace(/\t/g, ' ⇥ ');
    if (text.length > MAX_SHOWN_CHARS) text = `${text.slice(0, MAX_SHOWN_CHARS)} …`;
    shown.push(`[${i}] ${text}`);
  }
  const first = w.from + 1;
  const last = w.to;
  return `Bạn là chuyên gia trình bày văn bản quy phạm pháp luật Việt Nam.

Dưới đây là các dòng text trích từ file PDF của một văn bản đăng trên Công báo. PDF giữ nguyên chỗ xuống dòng khi in, nên một câu hoặc một đoạn dài bị ngắt thành nhiều dòng liên tiếp. Ký hiệu ⇥ là một ký tự tab trong PDF (thường gặp ở dòng căn đều hai lề, ở phần quốc hiệu/cơ quan ban hành in thành hai cột, và giữa các ô của bảng).

Gán nhãn cho TỪNG dòng có chỉ số từ ${first} đến ${last}, mỗi dòng đúng một nhãn:
- C: dòng trước bị cắt ngang giữa câu chỉ vì hết chiều ngang trang in, và dòng này viết tiếp đúng câu đó: ghép hai dòng lại thì câu đọc liền mạch. Chỉ dùng C trong trường hợp này.
- H: dòng này mở đầu một tiêu đề của chính văn bản này: Phần, Chương, Mục, Tiểu mục, Điều (ví dụ "Điều 14. Quy định chung …"), Phụ lục.
- N: mọi trường hợp còn lại: dòng mở đầu khoản, điểm, đoạn văn mới, gạch đầu dòng, "Căn cứ …", hàng/ô của bảng, quốc hiệu, khối chữ ký, …

Quy tắc bắt buộc:
- Dòng bắt đầu bằng số thứ tự khoản ("1.", "2.", …) hoặc ký hiệu điểm ("a)", "b)", "đ)", …) LUÔN là N, kể cả khi dòng trước kết thúc bằng "như sau:", dấu hai chấm hoặc dấu chấm phẩy. Liệt kê nhiều khoản/điểm liên tiếp không phải là viết tiếp một câu.
- Dòng bắt đầu bằng "Điều N." (có dấu chấm sau số) kèm tên điều là H, trừ khi nằm trong phần trích dẫn nguyên văn của văn bản sửa đổi.
- Nếu dòng trước đã kết thúc câu (dấu chấm, dấu chấm phẩy, dấu hai chấm) thì dòng này gần như luôn là N hoặc H.
- Dòng bắt đầu bằng "Điều 27, Điều 28 …", "Chương III Nghị định này", "Phụ lục I ban hành kèm theo …" mà đang viết tiếp câu ở dòng trước là tham chiếu: gán C, không gán H.
- Các điều/khoản nằm trong phần trích dẫn nguyên văn của văn bản sửa đổi (trong ngoặc kép, sẽ thay vào một văn bản khác) không phải tiêu đề của văn bản này: gán C hoặc N, không gán H.
- Tên tiêu đề dài bị ngắt sang dòng sau (dòng "Điều 5. Trách nhiệm của cơ quan" rồi dòng "quản lý nhà nước về giá") thì dòng sau gán C.
- Không nối các dòng của phần quốc hiệu/cơ quan ban hành in hai cột, và các hàng khác nhau của bảng.

Ví dụ (không thuộc văn bản đang xét):
[1] Điều 5. Phạt tiền đối với hành vi vi phạm về hồ sơ
[2] 1. Phạt tiền từ 1.000.000 đồng đến 3.000.000 đồng đối với hành vi không lưu
[3] giữ hồ sơ theo quy định tại khoản 2 Điều 7 và
[4] Điều 8 Nghị định này.
[5] 2. Hình thức xử phạt bổ sung như sau:
[6] a) Tịch thu tang vật vi phạm;
[7] b) Đình chỉ hoạt động từ 01 tháng đến 03 tháng.
[8] Điều 6. Hiệu lực thi hành
Nhãn đúng:
1 H
2 N
3 C
4 C
5 N
6 N
7 N
8 H

Chỉ trả về danh sách nhãn, mỗi dòng một mục dạng "chỉ_số nhãn", không giải thích.

Các dòng (dòng nằm ngoài khoảng ${first}..${last} chỉ để làm ngữ cảnh):
${shown.join('\n')}`;
}

class ResponseParseError extends Error {}

/**
 * Reads "index label" lines (C / N / H) for lines w.from+1 .. w.to. A missing
 * label counts as N (a new line, heading left to the parser).
 * Returns { join, notHeading, missing, dropped } — join as boundary indices.
 */
function parseResponse(content, w, L) {
  const labels = new Map();
  let dropped = 0;
  for (const m of content.matchAll(/^\s*\[?(\d+)\]?\s*[:\-=]?\s*"?([CNH])\b/gmu)) {
    const i = Number(m[1]);
    if (i >= w.from + 1 && i <= w.to) labels.set(i, m[2]);
    else dropped += 1;
  }
  const expected = w.to - w.from;
  if (labels.size < expected / 2) {
    throw new ResponseParseError(`only ${labels.size}/${expected} labels`);
  }
  const join = [];
  const notHeading = [];
  for (let i = w.from + 1; i <= w.to; i++) {
    const label = labels.get(i);
    if (label === 'C') join.push(i - 1);
    else if (label === 'N' && HEADING_CANDIDATE.test(L[i])) notHeading.push(i);
  }
  return { join, notHeading, missing: expected - labels.size, dropped };
}

// ---------------------------------------------------------------- env

/** Reads KEY=VALUE pairs from a dotenv file without printing anything. */
function readEnv(file) {
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

function modelConfig(name) {
  const env = readEnv(path.join(__dirname, '..', '..', '.env'));
  const prefix = { softdream: 'DOCUMENT_PROCESSOR_VLM', qwen: 'REFERENCE_EXTRACTION_LLM' }[name];
  if (!prefix) throw new Error(`unknown model "${name}" (softdream | qwen)`);
  const cfg = {
    baseURL: env[`${prefix}_BASE_URL`],
    apiKey: env[`${prefix}_API_KEY`],
    model: env[`${prefix}_MODEL`],
  };
  if (!cfg.baseURL || !cfg.model) throw new Error(`${prefix}_* not set in the root .env`);
  return cfg;
}

module.exports = {
  PROMPT_VERSION,
  HEADING_CANDIDATE,
  UNIT_MARKER_LINE,
  ResponseParseError,
  applyJoins,
  buildPrompt,
  contentPreserved,
  guardJoins,
  hashLines,
  joinsFromOutput,
  loadCorpus,
  makeWindows,
  modelConfig,
  parseResponse,
  parseRules,
  parseWithDecisions,
  preclean,
  readJsonl,
  ruleLines,
  ruleNotHeading,
  treeStats,
};
