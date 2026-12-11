#!/usr/bin/env node
/* Claude Code 세션 보드. 읽기만 한다 (훅·설정을 건드리지 않는다).
   띄우기는 PowerShell 프로필의 ccb.
   node board.js --json                         세션별 행을 JSON 으로 한 번 출력
   node board.js --once [--cols N] [--rows N]   화면을 한 번 그리고 끝난다 (시험·캡처용)
   node board.js --watch                        터미널 판, 10초마다
   --theme <이름>                 mocha(기본) tokyo rose nord desk latte. 없으면 BOARD_THEME
   BOARD_HIDE=폴더,폴더           보드에서 뺄 폴더
   BOARD_DIR=경로                 ~/.claude 대신 읽을 뿌리 (시험용)
   읽는 것: ~/.claude/sessions/<pid>.json (상태), projects/<slug>/<sessionId>.jsonl (기록 꼬리),
           같은 폴더의 memory/devlog.md, next_todos.md
   shortcut: sessions/*.json 과 jsonl 은 Claude Code 내부 형식이다. 판이 바뀌어 행이 비면
             `claude agents --json`(문서에 있는 출력)으로 상태 부분을 바꾼다. */
const fs = require('fs');
const path = require('path');
const os = require('os');

const CLAUDE = process.env.BOARD_DIR || path.join(os.homedir(), '.claude');
const CHUNK = 1 << 20;        // 뒤에서부터 1MB 씩
const MAX_BACK = 96 << 20;    // 기록 하나에서 최대 96MB 까지만 거슬러 올라간다
const MAX_FWD = 32 << 20;     // 한 번에 이만큼 넘게 늘면 캐시를 버리고 다시 거슬러 읽는다
const MAX_LINE = 400000;      // api-request-blob 같은 큰 줄은 파싱하지 않는다
const PROMPTS = 3;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const CTRL = /[\x00-\x1f\x7f-\x9f]/g;   // 기록 글에 든 ESC 등이 터미널에 닿지 않게
// 키·토큰은 화면에 그대로 안 띄운다 (12-02 친 글에 붙여 넣은 키가 카드에 보였다). 앞 글자만 남긴다
const SECRET = /\b(sk-ant-|sk-|ghp_|gho_|github_pat_|xox[abps]-|AKIA)[A-Za-z0-9_-]{8,}/g;
const mask = (s) => String(s).replace(SECRET, (m, p) => p + '…(가림)');
const oneLine = (s, n) => { s = String(s || '').replace(CTRL, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// 기록 파일 위치는 sessionId 별로 기억한다. 없으면 다음 갱신에 다시 찾는다
const found = new Map();
function findTranscript(claude, id) {
  const k = claude + '|' + id, hit = found.get(k);
  if (hit && fs.existsSync(hit)) return hit;
  const root = path.join(claude, 'projects');
  try {
    for (const d of fs.readdirSync(root)) {
      const f = path.join(root, d, id + '.jsonl');
      if (fs.existsSync(f)) { found.set(k, f); return f; }
    }
  } catch {}
  return null;
}

// 사용자가 친 글만 남긴다. 시스템이 넣은 user 기록(알림, 다른 세션 메시지, 압축 요약)은 null.
function typedPrompt(rec) {
  if (rec.isMeta || rec.isSidechain || rec.isCompactSummary) return null;
  const c = rec.message && rec.message.content;
  let text;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b.type === 'tool_result')) return null;
    text = c.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  } else return null;
  text = text.trim();
  const cmd = text.match(/<command-name>([^<]+)<\/command-name>/);
  if (cmd) {
    const arg = (text.match(/<command-args>([\s\S]*?)<\/command-args>/) || [])[1] || '';
    return (cmd[1] + ' ' + arg).trim();
  }
  text = text.replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, '[붙여넣기]')
             .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (!text) return null;
  if (/^(<|Another Claude session sent a message|This session is being continued|Caveat:|\[Request interrupted|\[Image:)/.test(text)) return null;
  return text;
}

function toolLabel(b) {
  const i = b.input || {};
  const what = i.description || (i.file_path && path.basename(i.file_path)) || i.pattern || i.skill || i.query || '';
  return oneLine(b.name + (what ? ': ' + what : ''), 90);
}

function parseLine(line) {
  if (line.length < 20 || line.length > MAX_LINE) return null;
  if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return null;
  let rec; try { rec = JSON.parse(line); } catch { return null; }
  return rec.isSidechain ? null : rec;
}

// 기록을 시간 순서로 하나씩 먹여 최근 친 요청, 마지막 말, 그 뒤의 도구 호출을 갱신한다
function apply(c, rec) {
  if (rec.timestamp) c.lastAt = rec.timestamp;
  if (rec.type === 'assistant') {
    const cs = rec.message && rec.message.content, m = rec.message && rec.message.model;
    if (typeof m === 'string' && m.startsWith('claude-')) {   // '<synthetic>' 같은 것은 건너뛴다
      c.model = m;
      // 컨텍스트 = 이 답을 받을 때 보낸 입력 전부 (캐시 쓰기·읽기 포함)
      const u = rec.message.usage, t = u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) : 0;
      if (t > 0) c.ctx = t;
    }
    // toolName: 아직 답이 안 온 마지막 도구 (입력 대기면 무엇을 기다리는지), tools: 마지막 친 요청 뒤로 쓴 도구 수
    if (Array.isArray(cs)) for (const b of cs) {
      if (b.type === 'text' && b.text && b.text.trim()) { c.said = b.text.trim(); c.saidAt = rec.timestamp; c.tool = null; c.toolName = null; }
      else if (b.type === 'tool_use') { c.tool = toolLabel(b); c.toolName = b.name; c.toolAt = rec.timestamp; c.tools = { ...c.tools, [b.name]: (c.tools[b.name] || 0) + 1 }; }
    }
  } else {
    const p = typedPrompt(rec);
    if (p) { c.prompts = c.prompts.concat({ at: rec.timestamp, text: p }).slice(-PROMPTS); c.tool = null; c.toolName = null; c.tools = {}; }
  }
}

// 처음엔 뒤에서부터 친 요청 PROMPTS 개와 마지막 말이 나올 때까지 읽는다. 끝의 줄바꿈 없는 조각은 쓰는 중일 수 있어 pos 밖에 둔다
function scanBack(fd, size, maxBack) {
  const c = { pos: size, prompts: [], said: null, saidAt: null, model: null, ctx: null, tool: null, toolName: null, tools: {}, toolAt: null, lastAt: null, partial: false, bytes: 0 };
  const recs = [];
  let pos = size, carry = Buffer.alloc(0), posSet = false, np = 0, said = false;
  const done = () => np >= PROMPTS && said;
  while (pos > 0 && c.bytes < maxBack && !done()) {
    const n = Math.min(CHUNK, pos), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, pos - n);
    pos -= n; c.bytes += n;
    let data = Buffer.concat([buf, carry]);
    // 줄바꿈이 나올 때까지 거슬러 올라가 쓰는 중인 줄의 시작을 pos 로 잡는다 (뒤에 완성되면 그 줄부터 읽는다)
    if (!posSet) { const e = data.lastIndexOf(10) + 1; if (e) { c.pos = pos + e; posSet = true; } data = data.subarray(0, e); }
    const k = pos > 0 ? data.indexOf(10) + 1 : 0;   // 맨 앞 조각 줄은 다음 청크와 합친다
    carry = data.subarray(0, k);
    const lines = data.subarray(k).toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0 && !done(); i--) {
      const rec = parseLine(lines[i]);
      if (!rec) continue;
      if (rec.type === 'user') { if (!typedPrompt(rec)) continue; np++; }
      else if (rec.type === 'assistant') {
        const cs = rec.message && rec.message.content;
        if (!Array.isArray(cs)) continue;
        if (cs.some((b) => b.type === 'text' && b.text && b.text.trim())) said = true;
      } else continue;
      recs.push(rec);
    }
  }
  if (!posSet) c.pos = pos;
  c.partial = pos > 0 && !done();
  recs.reverse().forEach((r) => apply(c, r));
  return c;
}

// 파일마다 읽은 위치와 결과를 기억해 두 번째부터는 늘어난 부분만 읽는다.
// shortcut: 같은 크기로 내용이 바뀌거나 앞부분이 고쳐지는 것은 못 알아챈다(줄어들 때만 다시 읽음), 기록이 고쳐쓰기로 바뀌면 캐시를 없앤다
const tails = new Map();
function readTail(file, o = {}) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let c = tails.get(file), bytes = 0;
    if (c && (size < c.pos || size - c.pos > MAX_FWD)) c = null;
    if (!c) { c = scanBack(fd, size, o.maxBack || MAX_BACK); bytes = c.bytes; }
    else if (size > c.pos) {
      const buf = Buffer.alloc(size - c.pos);
      fs.readSync(fd, buf, 0, buf.length, c.pos);
      bytes = buf.length;
      const e = buf.lastIndexOf(10) + 1;
      for (const l of buf.subarray(0, e).toString('utf8').split('\n')) { const rec = parseLine(l); if (rec) apply(c, rec); }
      c.pos += e;
      c.partial = c.partial && c.prompts.length < PROMPTS;
    }
    tails.set(file, c);
    return { prompts: c.prompts.slice(), said: c.said, saidAt: c.saidAt, model: c.model, ctx: c.ctx, tool: c.tool, toolName: c.toolName, tools: { ...c.tools }, toolAt: c.toolAt, lastAt: c.lastAt, partial: c.partial, bytesRead: bytes };
  } finally { fs.closeSync(fd); }
}

function readMemory(dir) {
  const m = { devlog: null, open: 0, due: [] };
  try {
    const h = fs.readFileSync(path.join(dir, 'devlog.md'), 'utf8').match(/^##\s+(.+)$/m);
    if (h) m.devlog = h[1].trim();
  } catch {}
  try {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    for (const line of fs.readFileSync(path.join(dir, 'next_todos.md'), 'utf8').split(/\r?\n/)) {
      if (!/^\s*-\s*\[ \]/.test(line)) continue;
      m.open++;
      const due = line.match(/due\s+(\d{4}-\d{2}-\d{2})/);
      if (due && due[1] <= today) m.due.push(oneLine(line.replace(/^\s*-\s*\[ \]\s*/, ''), 80));
    }
  } catch {}
  return m;
}

function ago(ms, now) {
  if (!ms) return '';
  const m = Math.max(0, Math.floor((now - ms) / 60000));
  return m < 1 ? '방금' : m < 60 ? `${m}분` : m < 1440 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${Math.floor(m / 1440)}일`;
}

// 사양 「읽는 자료」 상태: 모든 세션은 네 묶음 중 정확히 하나. shell 과 모르는 값은 일하는 중
const MINE_MS = 2 * 3600e3;   // 답을 끝낸 지 2시간 안이면 내 차례, 넘으면 쉬는 중 (12-02 사용자 "쉬는중을 2시간으로", 전엔 1시간)
function groupOf(status, since, now) {
  if (status === 'waiting') return 'waiting';
  if (status === 'idle') return since && now - since < MINE_MS ? 'mine' : 'rest';
  return 'busy';
}

// 입력 대기가 무엇을 기다리는지: 답이 안 온 마지막 도구로 가른다. 도구가 없으면 모른다(null)
const waitKind = (name) => (name === 'AskUserQuestion' ? '질문' : name === 'ExitPlanMode' ? '계획 확인' : name ? '허락' : null);

// 세션 파일 값의 형이 맞는지. 이름과 waitingFor 의 형은 안 본다 (실물 형을 못 봄)
// shortcut: 필수 다섯 값(pid, sessionId, cwd, kind, status)과 숫자 두 값, procStart 만 본다. 형이 더 바뀌면 이 목록에 더한다
const okSession = (s) => !!s && typeof s.pid === 'number' && ['sessionId', 'cwd', 'kind', 'status'].every((k) => typeof s[k] === 'string') &&
  ['startedAt', 'statusUpdatedAt'].every((k) => s[k] == null || typeof s[k] === 'number') && (s.procStart == null || ['string', 'number'].includes(typeof s.procStart));

// 문서에 있는 공식 출력. 비동기라 키와 클릭을 막지 않는다. 부를 때는 collect 가 정한다 (시험에서는 o.fetchOfficial 로 바꿔 끼운다)
const fetchOfficial = () => new Promise((res, rej) => require('child_process').execFile('claude', ['agents', '--json'], { encoding: 'utf8', timeout: 15000, windowsHide: true }, (e, out) => {
  if (e) return rej(e);
  try { const j = JSON.parse(out); Array.isArray(j) ? res(j) : rej(new Error('배열이 아님')); } catch (x) { rej(x); }
}));
const OFFICIAL_EVERY = 300e3;
const official = new Map();   // claude 폴더별 { at, data, failed }
const sessionPids = (claude) => { try { return fs.readdirSync(path.join(claude || CLAUDE, 'sessions')).filter((x) => /^\d+\.json$/.test(x)).map((x) => parseInt(x, 10)); } catch { return []; } };

// 세션 파일 상태. 못 읽은 횟수와 직전 카드를 기억한다 (쓰는 순간에 읽혀도 카드가 깜박이지 않게, E20)
// o.procs: pid -> 시작 FILETIME 문자열 (도우미 답). o.fetchOfficial: 공식 출력 가져오기
const sess = new Map();
function collect(o = {}) {
  const claude = o.claudeDir || CLAUDE, isAlive = o.isAlive || alive, now = o.now || Date.now();
  const hide = (process.env.BOARD_HIDE || '').split(',').filter(Boolean);
  const dir = path.join(claude, 'sessions'), settings = readJson(path.join(claude, 'settings.json'));
  const rows = [], notes = [], parsed = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((x) => /^\d+\.json$/.test(x)); } catch {}
  for (const f of files) {
    const pid = parseInt(f, 10), key = dir + '|' + f;
    if (!isAlive(pid)) { sess.delete(key); continue; }
    const st = sess.get(key) || { fails: 0, row: null };
    sess.set(key, st);
    const s = readJson(path.join(dir, f));
    if (!s) {
      if (++st.fails >= 3) { st.row = null; notes.push(`세션 파일을 못 읽음 (pid ${pid})`); }
      else if (st.row) rows.push(st.row);
      continue;
    }
    st.fails = 0; st.row = null;
    // E4: 죽은 세션의 pid 를 다른 프로세스가 쓰면 시작 시각이 다르다
    const live = o.procs && o.procs[pid];
    if (live != null && s.procStart != null && String(s.procStart) !== String(live)) continue;
    parsed.push({ pid, s, st, bad: !okSession(s) });
  }
  // 공식 출력: 처음, 5분마다, 형식이 다른 파일을 본 주기에 부른다
  const od = official.get(claude) || { at: -Infinity, data: null, failed: false };
  official.set(claude, od);
  // fetchOfficial 이 Promise 를 주면 뒤에서 캐시를 채운다. collect 는 늘 캐시만 읽으므로 이번 주기에 새로 온 형식 다른 파일은 다음 주기부터 채워진다
  if (o.fetchOfficial && !od.busy && (parsed.some((x) => x.bad) || now - od.at >= OFFICIAL_EVERY)) {
    od.at = now;
    const ok = (d) => { od.data = d; od.failed = false; }, ko = () => { if (!od.failed) od.newFail = true; od.failed = true; };
    try { const r = o.fetchOfficial(); if (r && r.then) { od.busy = true; r.then(ok, ko).then(() => { od.busy = false; }); } else ok(r); } catch { ko(); }
  }
  if (od.newFail) { notes.push('공식 출력(claude agents --json)을 못 읽음'); od.newFail = false; }
  for (let { pid, s, st, bad } of parsed) {
    if (bad) {
      notes.push(`세션 파일 형식이 다르다 (pid ${pid}${s && typeof s.version === 'string' ? ', 판 ' + s.version : ''})`);
      const e = od.data && od.data.find((a) => a && a.pid === pid && typeof a.sessionId === 'string' && typeof a.status === 'string');
      if (!e) continue;
      s = { pid, sessionId: e.sessionId, cwd: e.cwd, kind: e.kind, name: e.name, status: e.status, startedAt: e.startedAt, official: true };
    }
    if (!s.sessionId || s.kind !== 'interactive') continue;
    const folder = path.basename(s.cwd || '');
    if (hide.includes(folder)) continue;
    const since = s.statusUpdatedAt || s.updatedAt || null, status = s.status || '?';
    const row = {
      pid: s.pid, sessionId: s.sessionId, name: s.name || folder, folder, cwd: s.cwd, status, waitingFor: s.waitingFor || null,
      since, startedAt: s.startedAt || null, age: ago(since, now),
      // 공식 출력에는 상태가 바뀐 시각이 없다. 내 차례일 수 있어 idle 은 내 차례로 둔다
      group: s.official && status === 'idle' ? 'mine' : groupOf(status, since, now),
      prompts: [], said: null, saidAt: null, tool: null, devlog: null, open: 0, due: [],
    };
    try {
      const t = findTranscript(claude, s.sessionId);
      if (t) {
        Object.assign(row, readTail(t));
        row.ctxMax = ctxWindow(row.model, settings);
        Object.assign(row, readMemory(path.join(path.dirname(t), 'memory')));
      } else row.empty = '아직 기록 없음';
    } catch (e) { row.error = String(e.message || e); }
    row.waitKind = row.group === 'waiting' ? waitKind(row.toolName) : null;
    st.row = row;
    rows.push(row);
  }
  // 화면 순서는 탭 순서(order)가 정한다. 여기서는 시작 시각 순
  rows.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0) || (a.pid || 0) - (b.pid || 0));
  rows.note = notes.join('  ');
  return rows;
}

// ---- 탭 맞추기 (R7, E5, E9, E10, E17). 제목은 cc·ccl 이 붙인다: 폴더 이름, 칸이 여럿이면 '_' 앞부분을 ' | ' 로 이은 것
// 같은 폴더의 k 번째 세션(시작 시각 순)은 맞는 탭 중 k 번째로 간다
// shortcut: 제목이 세션 name 을 포함하는 규칙 (3)은 PC 앞 점검(E10) 결과를 받은 뒤에 넣는다
function matchTab(s, tabs, k) {
  const hits = [];
  for (const t of [...tabs].sort((a, b) => a.win - b.win || a.idx - b.idx)) {
    const parts = String(t.title).split(' | ');
    let i = parts.indexOf(s.folder);
    if (i < 0 && parts.length > 1) i = parts.indexOf(s.folder.split('_')[0]);
    if (i >= 0) hits.push({ win: t.win, idx: t.idx, pane: i });
  }
  return hits[k] || null;
}

// rows 에 tab({win, idx, pane} 또는 null)을 달아 탭 순서로. 못 찾은 것은 시작 시각 순으로 뒤에
function order(rows, tabs) {
  const seen = {};
  return [...rows].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0) || (a.pid || 0) - (b.pid || 0))
    .map((r) => { const k = seen[r.folder] = (seen[r.folder] === undefined ? -1 : seen[r.folder]) + 1; return { ...r, tab: matchTab(r, tabs, k) }; })
    .sort((a, b) => !a.tab - !b.tab || (a.tab && (a.tab.win - b.tab.win || a.tab.idx - b.tab.idx || a.tab.pane - b.tab.pane)) || 0);
}

// 칸 고르기는 보드와 같은 창이고 칸이 여럿인 탭일 때만 (E9)
function selectLine(m, tabs) {
  const t = tabs.find((x) => x.win === m.win && x.idx === m.idx);
  return `select ${m.win} ${m.idx} ${t && t.board && String(t.title).includes(' | ') ? m.pane : -1}`;
}

// ---- 입력 (E16). state.paste 는 붙여넣기 도중인지. 조각이 나뉘어 와도 이어서 버린다
const PASTE_ON = '\x1b[200~', PASTE_OFF = '\x1b[201~';
const PASTE_MAX = 2000;   // 끝 표시가 안 와도 이 시간 뒤에는 키를 다시 받는다
function parseInput(state, buf, now = Date.now()) {
  if (String(buf) === '\x03') return { quit: true };   // 붙여넣기 중이어도
  if (state.paste && now - state.pasteAt > PASTE_MAX) state.paste = false;
  let s = String(buf), out = '', marked = false;
  while (s) {
    const mark = state.paste ? PASTE_OFF : PASTE_ON, at = s.indexOf(mark);
    if (at < 0) { if (!state.paste) out += s; break; }
    if (!state.paste) out += s.slice(0, at);
    s = s.slice(at + mark.length); state.paste = !state.paste; if (state.paste) state.pasteAt = now; marked = true;
  }
  if (marked) return null;   // 붙여넣기가 낀 묶음은 통째로 버린다
  const m = out.match(/\x1b\[<0;(\d+);(\d+)M/);   // 왼쪽 버튼 누름만. 좌표는 1부터라 0부터로 바꾼다
  if (m) return { click: { x: Number(m[1]) - 1, y: Number(m[2]) - 1 } };
  if (out === 'q' || out === '\x03') return { quit: true };
  if (/^[1-9]$/.test(out)) return { key: Number(out) };
  return null;
}

// 답을 기다리는 동안 들어온 요청은 마지막 하나만 남긴다 (E16)
function lastOnly(run, onErr = () => {}) {
  let busy = false, next = null;
  const go = async (x) => {
    if (busy) { next = [x]; return; }
    busy = true;
    try { await run(x); } catch (e) { onErr(e); } finally { busy = false; if (next) { const [n] = next; next = null; go(n); } }
  };
  return go;
}

// ---- pwsh 도우미 (E6). 한 줄 요청, 한 줄 답. 3초 안에 답이 없거나 끝나 버리면 죽이고 다음 요청 때 새로 띄운다
function createHelper({ command, args, timeout = 3000, firstTimeout = 10000 }) {
  let child = null, chain = Promise.resolve();
  const start = () => {
    const c = require('child_process').spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    c.buf = ''; c.wait = null; c.first = true;   // pwsh 시작과 어셈블리 로딩이 첫 요청에 든다
    const fail = () => { if (child === c) child = null; if (c.wait) c.wait(new Error('도우미 응답 없음')); };
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => {
      c.buf += d;
      const i = c.buf.indexOf('\n');
      if (i >= 0 && c.wait) { const l = c.buf.slice(0, i).trim(); c.buf = c.buf.slice(i + 1); c.wait(null, l); }
    });
    c.on('error', fail); c.on('exit', fail); c.stdin.on('error', () => {});
    return c;
  };
  const once = (line) => new Promise((res, rej) => {
    if (!child) child = start();
    const c = child;
    const t = setTimeout(() => { c.kill(); if (child === c) child = null; c.wait(new Error('도우미 응답 없음')); }, c.first ? firstTimeout : timeout);
    c.first = false;
    c.wait = (err, text) => { clearTimeout(t); c.wait = null; err ? rej(err) : res(text); };
    c.stdin.write(line + '\n');
  });
  return {
    ask(line) { const p = chain.then(() => once(line)); chain = p.catch(() => {}); return p; },
    close() { if (child) child.kill(); child = null; },
  };
}

// ---- 화면: 카드는 채운 면에 폴더 색 둥근 테두리 (사양 「화면」, 12-02). 색은 테마(THEMES)
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const wideCp = (c) => (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
  (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1f64f) ||
  (c >= 0x1f680 && c <= 0x1f6ff) || (c >= 0x1f900 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd) ||
  c === 0x2705 || c === 0x274c || c === 0x2728 || c === 0x2b50 || (c >= 0x231a && c <= 0x231b) || (c >= 0x23e9 && c <= 0x23f3);
const zeroCp = (c) => (c >= 0x300 && c <= 0x36f) || (c >= 0x200b && c <= 0x200f) || (c >= 0xfe00 && c <= 0xfe0f) || c === 0x2060;
// shortcut: 이모지 폭은 범위표로 센다(ZWJ 조합, 국기는 틀릴 수 있다), 터미널 실측과 다르면 표를 고친다
function width(s) {
  const cs = [...String(s).replace(ANSI, '')].map((ch) => ch.codePointAt(0));
  let n = 0;
  cs.forEach((c, i) => { n += zeroCp(c) ? 0 : wideCp(c) || cs[i + 1] === 0xfe0f ? 2 : 1; });   // U+FE0F 가 붙은 글자는 2칸
  return n;
}
// w 칸 안으로 자르고 잘렸으면 … 을 붙인다
function cut(s, w) {
  let out = '';
  for (const ch of s) {
    if (width(out + ch) > w - 1) return w > 0 ? out + '…' : '';
    out += ch;
  }
  return out;
}
function pad(s, w) {
  s = String(s).replace(CTRL, ' ');
  const t = width(s) > w ? cut(s, w) : s;
  return t + ' '.repeat(Math.max(0, w - width(t)));
}
const fit = (s, w) => { s = oneLine(s, Infinity); return width(s) > w ? cut(s, w) : s; };

// 색은 테마 하나에서만 온다. layout 이 읽는 현재 테마는 모듈에 하나
const THEMES = {
  // load: PC 사용량 막대(상태 색과 다른 색), hot: 사용량이 높을 때. model·ctx·limit 은 statusline 과 같은 색 (모델, 컨텍스트, 한도)
  mocha: { base: '1e1e2e', card: '181825', strip: '313244', text: 'cdd6f4', sub: 'a6adc8', dim: '7f849c', red: 'f38ba8', yellow: 'f9e2af', green: 'a6e3a1', blue: '89b4fa', onFill: '11111b', load: 'b4befe', hot: 'fab387', model: 'cba6f7', ctx: '89dceb', limit: 'f5c2e7' },
  tokyo: { base: '1a1b26', card: '16161e', strip: '292e42', text: 'c0caf5', sub: 'a9b1d6', dim: '565f89', red: 'f7768e', yellow: 'e0af68', green: '9ece6a', blue: '7aa2f7', onFill: '15161e', load: 'bb9af7', hot: 'ff9e64', model: '9d7cd8', ctx: '7dcfff', limit: 'ff75a0' },
  rose: { base: '191724', card: '1f1d2e', strip: '26233a', text: 'e0def4', sub: '908caa', dim: '6e6a86', red: 'eb6f92', yellow: 'f6c177', green: '9ccfd8', blue: 'c4a7e7', onFill: '191724', load: 'ebbcba', hot: 'ea9a97', model: 'c4a7e7', ctx: '9ccfd8', limit: 'ebbcba' },
  nord: { base: '2e3440', card: '3b4252', strip: '434c5e', text: 'eceff4', sub: 'd8dee9', dim: '7b88a1', red: 'bf616a', yellow: 'ebcb8b', green: 'a3be8c', blue: '88c0d0', onFill: '2e3440', load: 'b48ead', hot: 'd08770', model: '81a1c1', ctx: '8fbcbb', limit: 'b48ead' },
  desk: { base: '000000', card: '101010', strip: '1f1f1f', text: 'd0d0d0', sub: '9a9a9a', dim: '6b6b6b', red: 'ff4d4d', yellow: 'ffb000', green: '4dd0e1', blue: '5aa9ff', onFill: '000000', load: '8f8fff', hot: 'ff7a00', model: 'c58fff', ctx: '4dd0e1', limit: 'ff6fd8' },
  latte: { base: 'eff1f5', card: 'e6e9ef', strip: 'ccd0da', text: '4c4f69', sub: '5c5f77', dim: '8c8fa1', red: 'd20f39', yellow: 'df8e1d', green: '40a02b', blue: '1e66f5', onFill: 'eff1f5', load: '7287fd', hot: 'fe640b', model: '8839ef', ctx: '04a5e5', limit: 'ea76cb' },
};
let theme = THEMES.mocha;
// 모르는 이름은 mocha 로. 적용한 이름을 돌려줘 부른 쪽이 알림을 띄운다
function setTheme(name) { const k = Object.hasOwn(THEMES, name) ? name : 'mocha'; theme = THEMES[k]; return k; }
const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(';');
const sgr = (fg, bg, bold) => `[0${bold ? ';1' : ''}${fg ? ';38;2;' + rgb(theme[fg] || fg) : ''}${bg ? ';48;2;' + rgb(theme[bg] || bg) : ''}m`;
const gap = (n) => [null, 'base', false, ' '.repeat(n)];
// 토큰이나 rrggbb 둘을 t 비율로 섞은 rrggbb (0 이면 a, 1 이면 b)
const mix = (a, b, t) => {
  const x = rgb(theme[a] || a).split(';'), y = rgb(theme[b] || b).split(';');
  return x.map((v, k) => Math.round(+v + (y[k] - v) * t).toString(16).padStart(2, '0')).join('');
};
// 기울기 색: stops = [[위치 0~1, 색], ...] 를 위치 p 에서
const ramp = (stops, p) => {
  const k = stops.findIndex(([q]) => q >= p);
  if (k <= 0) return k === 0 ? stops[0][1] : stops[stops.length - 1][1];
  const [p0, c0] = stops[k - 1], [p1, c1] = stops[k];
  return mix(c0, c1, (p - p0) / (p1 - p0));
};
// n 칸 막대. ratio 만큼 채우고 끝 칸은 ⅛ 칸 글자로, 칸 색은 colorAt(칸 가운데 위치). 빈 칸은 empty 바탕
const EIGHTHS = ' ▏▎▍▌▋▊▉█';
const meterCell = (ratio, n, i, colorAt, empty = 'strip') => {
  const f = Math.max(0, Math.min(1, Math.max(0, Math.min(1, ratio)) * n - i)), c = colorAt((i + 0.5) / n), e = Math.round(f * 8);
  return e >= 8 ? [null, c, false, ' '] : e <= 0 ? [null, empty, false, ' '] : [c, empty, false, EIGHTHS[e]];
};
// 같은 색 빈칸 조각은 하나로 합친다 (글자 수를 줄이고 시험이 읽기 쉽게)
const merge = (segs) => segs.reduce((a, s) => { const l = a[a.length - 1]; if (l && l[0] === s[0] && l[1] === s[1] && l[2] === s[2] && /^ +$/.test(s[3]) && /^ +$/.test(l[3])) l[3] += s[3]; else a.push([...s]); return a; }, []);
const meter = (ratio, n, colorAt, empty) => merge(Array.from({ length: n }, (_, i) => meterCell(ratio, n, i, colorAt, empty)));

// 폴더 색(카드 테두리 왼쪽): ccl 프로필(Windows Terminal Fragments)의 탭 색을 폴더 이름으로 찾는다 (사양 「화면」, E23). main 만 읽는다.
// sgr 의 fg, bg 는 테마 토큰 이름이거나 rrggbb 다
const FRAGMENT = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows Terminal', 'Fragments', 'claude-cc', 'cc-projects.json');
let tabColors = {};
function loadColors(file = FRAGMENT) {
  tabColors = {};
  try {
    for (const p of JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')).profiles || []) {
      const c = /^#([0-9a-f]{6})$/i.exec(p.tabColor || '');
      if (c && p.startingDirectory) tabColors[path.win32.basename(p.startingDirectory).toLowerCase()] = c[1];
    }
  } catch { /* 파일이 없거나 깨졌으면 테두리 왼쪽도 회색으로 그린다 */ }
  return tabColors;
}

// segs = [[fg, bg, bold, text], ...] 를 W 칸 한 줄로. 모자라면 base 로 채우고 넘치면 자른다
function line(segs, W) {
  let out = '', left = W;
  for (let [fg, bg, bold, t] of segs) {
    if (left <= 0) break;
    t = String(t).replace(CTRL, ' ');
    if (!t) continue;   // 빈 조각은 색 코드도 안 낸다
    const s = width(t) > left ? cut(t, left) : t;
    out += sgr(fg, bg, bold) + s; left -= width(s);
  }
  return out + sgr(null, 'base') + ' '.repeat(left) + '\x1b[0m';
}

// claude-fable-5-2 → fable 5.2, claude-sonnet-4-5-20250929 → sonnet 4.5. 모르는 꼴은 claude- 만 뗀다
const shortModel = (m) => String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/^([a-z]+)-(\d+)(?:-(\d+))?$/, (_, n, a, b) => `${n} ${a}${b ? '.' + b : ''}`);

const LABEL = { waiting: '입력 대기', mine: '내 차례', busy: '일하는 중', rest: '쉬는 중' };
// 일하는 카드의 스피너. watch 가 일하는 세션이 있을 때만 SPIN_MS 마다 다시 그린다
const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏', SPIN_MS = 200;
const spinFrame = (now = Date.now()) => SPIN[Math.floor(now / SPIN_MS) % SPIN.length];
// 맨 아랫줄 얼굴: 픽셀 곰이 앉을 자리가 없을 때 보드 전체 상태를 글자 얼굴로 (입력 대기 > 내 차례 > 일하는 중 > 다 쉼). ASCII 만 (폭이 흔들리지 않게)
const mascot = (cnt) => (cnt.waiting ? '(o.o)!' : cnt.mine ? '(^.^)/' : cnt.busy ? '(^.^)' : '(-.-) zZ');
const resting = (r) => r.group === 'mine' || r.group === 'rest';
// 픽셀 북극곰(12-07, 12-02 고양이 대신): 16×16 점을 반칸 글자 ▀(위 점 글자색, 아래 점 바탕색)로 16칸×8줄. 자리가 있으면 아랫줄 얼굴 대신 이것
// 그림은 Clint Bellanger 「Tiny Creatures」(CC0, opengameart.org/content/tiny-creatures) 북극곰 칸 그대로. 색은 테마와 상관없이 그림 것
// . 투명, A 테두리·눈, B 털, C 그늘·주둥이, D 코, P 볼. 곰은 보드에만 둔다 (세션 창 모드 desk-cat 은 12-02 사용자가 빼라고 함)
const PET = ['....AAAA..AAAA..', '...AAAAAAAAAAAA.', '...AABBAAAABBAA.', '...AABCBBBBCBAAA', '..AAABBBBBBBBBAA', '..AABBBBACCABBAA', '.AAABBBBBCCCBBAA', 'AAABBBBBBCDDBBAA',
  'AABBBBBBBCDDBBAA', 'AABBBBCBBBBBBAAA', 'AABBBBBCCCCCCAAA', 'AABBBBBBCCCCBAA.', 'AABBBBBBCCCCBAA.', 'AACBBBCBBCCBBAA.', 'AAABBCCBBCCBBAA.', '.AABBAABBCABBAA.'];
const PET_INK = { A: '3f2631', B: 'ffffff', C: 'c0cbdc', D: '52607c', P: 'limit' };
const PET_SHUT = [[7, 5], [8, 5], [11, 5], [12, 5]], PET_CHEEK = [[7, 6], [12, 6]];   // 감은 눈은 눈 자리에서 옆으로 두 점 D, 볼은 눈 아래
const PET_PX = 16, PET_W = PET_PX + 4, PET_H = PET_PX / 2;
const blinkAt = (now) => now % 5000 < 300;
// 표정은 보드 전체 상태로 (아랫줄 얼굴과 같은 순서): 입력 대기 ! 깜빡임, 내 차례 볼 빨강, 일하는 중 1.2초마다 좌우로 돌아봄, 다 쉬면 잠
function petMood(cnt, now) {
  const eyes = blinkAt(now) ? 'closed' : 'open';
  if (cnt.waiting) return { eyes, blush: false, flip: false, mark: now % 1000 < 500 ? '!' : '', ink: 'red' };
  if (cnt.mine) return { eyes, blush: true, flip: false, mark: '', ink: 'limit' };
  if (cnt.busy) return { eyes, blush: false, flip: Math.floor(now / 1200) % 2 === 1, mark: '', ink: 'limit' };
  return { eyes: 'closed', blush: false, flip: false, mark: Math.floor(now / 1000) % 2 ? 'zZ' : 'z', ink: 'dim' };
}
// PET_H 줄, 줄마다 PET_W 칸 segs: 빈칸 하나, 그림 16칸, 첫 줄 오른쪽 3칸에 옆 글
function petLines(cnt, now) {
  const m = petMood(cnt, now), px = PET.map((r) => r.split(''));
  const put = (pts, ch) => pts.forEach(([x, y]) => { px[y][x] = ch; });
  if (m.eyes === 'closed') put(PET_SHUT, 'D');
  if (m.blush) put(PET_CHEEK, 'P');
  if (m.flip) px.forEach((r) => r.reverse());
  return Array.from({ length: PET_H }, (_, k) => {
    const segs = [gap(1)];
    for (let x = 0; x < PET_PX; x++) {
      const t = PET_INK[px[2 * k][x]], b = PET_INK[px[2 * k + 1][x]];
      segs.push(!t && !b ? gap(1) : t === b ? [null, t, false, ' '] : t ? [t, b || 'base', false, '▀'] : [b, 'base', false, '▄']);
    }
    segs.push([m.ink, 'base', true, pad(k === 0 ? ' ' + m.mark : '', 3)]);
    return merge(segs);
  });
}

// ---- 사용량. PC 전체는 node(os)로, 세션별은 도우미 usage 답으로 잰다
const fmtMem = (b) => (b < 2 ** 30 ? `${Math.round(b / 2 ** 20)}MB` : `${(b / 2 ** 30).toFixed(1)}GB`);
const cpuTimes = (cpus = os.cpus()) => cpus.reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
// 누적 시간 두 표본 사이의 PC 전체 CPU %. 앞 표본이 없으면 null
const cpuPct = (a, b) => (a && b && b.total > a.total ? Math.round(100 * (1 - (b.idle - a.idle) / (b.total - a.total))) : null);
const sysUse = (cpu = null, hist = []) => ({ cpu, hist, used: os.totalmem() - os.freemem(), total: os.totalmem() });
const HOT = { cpu: 80, ram: 85, mem: 2 ** 30 };   // 이 값부터 피치색 (상태 색 빨강·노랑과 섞이지 않게 따로 둔다)
const SPARK = 12, METER = 10;   // 틱 12개 = 10초마다 2분
// CPU 지난 값들을 아래 막대 글자로, 오른쪽이 지금. 모자란 앞자리는 빈칸
// 높이는 제곱근 눈금: 평소 5~15%가 바닥에 붙어 평평해 보이지 않게 (10% ▃, 50% ▆)
const spark = (hist, n = SPARK) => { const h = hist.slice(-n); return ' '.repeat(n - h.length) + h.map((v) => '▁▂▃▄▅▆▇█'[Math.min(7, Math.max(0, Math.round(Math.sqrt(Math.max(0, v) / 100) * 7)))]).join(''); };
// 맨 윗줄 사용량 조각. rich: CPU 틱 차트(마지막 틱만 밝게, tick 이 거짓이면 숫자)와 RAM 칸 막대, 아니면 숫자만
function usageSegs(sys, rich, tick = rich) {
  const pct = Math.round((100 * sys.used) / sys.total), g = (b) => (b / 2 ** 30).toFixed(1);
  const hotC = sys.cpu != null && sys.cpu >= HOT.cpu, hotR = pct >= HOT.ram, seg = (fg, t, bold = false, bg = 'base') => [fg, bg, bold, t];
  const cpuNum = sys.cpu == null ? [] : [seg('sub', 'CPU '), seg(hotC ? 'hot' : 'text', `${sys.cpu}%`)];
  if (!rich) return [...cpuNum, ...(cpuNum.length ? [seg('sub', '  ')] : []), seg('sub', 'RAM '), seg(hotR ? 'hot' : 'text', `${pct}%`), seg('dim', ` ${g(sys.used)}/${g(sys.total)}GB   `)];
  const out = [];
  if (sys.cpu != null && !tick) out.push(...cpuNum, seg('sub', '   '));
  else if (sys.cpu != null) {
    const s = spark(sys.hist && sys.hist.length ? sys.hist : [sys.cpu]);
    // 틱 차트도 RAM 막대처럼 surface0 면 위에 그린다
    out.push(seg('sub', 'CPU '), seg(hotC ? 'hot' : 'load', s.slice(0, -1), false, 'strip'), seg(hotC ? 'hot' : 'text', s.slice(-1), true, 'strip'), seg(hotC ? 'hot' : 'text', ` ${String(sys.cpu).padStart(3)}%`), seg('sub', '   '));
  }
  out.push(seg('sub', 'RAM '), ...meter(pct / 100, METER, () => (hotR ? 'hot' : 'load')),
    seg(hotR ? 'hot' : 'text', ` ${String(pct).padStart(3)}%`), seg('dim', ` ${g(sys.used)}/${g(sys.total)}GB   `));
  return out;
}
const p2 = (x) => String(x).padStart(2, '0');
const fmtDay = (t) => `${p2(t.getMonth() + 1)}-${p2(t.getDate())}(${'일월화수목금토'[t.getDay()]})`;
// 한도: 상태줄(statusline-command.sh)이 남긴 Claude Code rate_limits 의 five_hour, seven_day
const LIMITS = path.join(CLAUDE, 'cache', 'rate-limits.json'), LIMIT_HOT = 80, LIMIT_METER = 5;
const WEEK_MS = 7 * 864e5, FIVE_MS = 5 * 3600e3, PACE_WARN = 5, PACE_HOT = 15;
// 창 하나 { used_percentage, resets_at } → { pct, resets, el }. 리셋 시각이 지났거나 값이 없으면 null
// el: span(창 길이)을 주면 지난 시간 비율 0~1. shortcut: 창이 리셋 span 전에 시작한다고 본다(안 잼), 틀리면 속도 눈금만 어긋난다
function limitOf(w, now = Date.now(), span = 0) {
  const pct = w ? Number(w.used_percentage) : NaN;
  const at = w ? (typeof w.resets_at === 'number' ? w.resets_at * 1000 : Date.parse(w.resets_at)) : NaN;   // 판에 따라 epoch 초나 ISO 글
  if (!Number.isFinite(pct) || !(at > now)) return null;
  return { pct: Math.round(pct), resets: at, el: span ? Math.min(1, Math.max(0, 1 - (at - now) / span)) : null };
}
const readLimits = (j = readJson(LIMITS), now = Date.now()) => ({ five: limitOf(j && j.five_hour, now, FIVE_MS), week: limitOf(j && j.seven_day, now, WEEK_MS) });
// 한도 색: 쓴 양이 지난 시간보다 PACE_WARN 넘게 앞서면 분홍과 피치 사이, PACE_HOT 넘게 앞서거나 80%부터 피치 (claude-powerline 의 +5, +15 눈금)
const limitColor = (w) => { const ahead = w.el == null ? 0 : w.pct - 100 * w.el; return w.pct >= LIMIT_HOT || ahead > PACE_HOT ? 'hot' : ahead > PACE_WARN ? mix('limit', 'hot', 0.5) : 'limit'; };
// 맨 윗줄 한도 조각 하나. rich: 5칸 막대(상태줄 막대와 같은 칸 수, 끝 칸은 ⅛ 칸), 아니면 숫자만. 뒤에 리셋 시각, day 면 날짜도
// 속도(el 이 있을 때): 지난 시간 자리에 눈금
function limitSegs(label, w, rich, day) {
  if (!w) return [];
  const c = limitColor(w);
  const seg = (fg, t, bg = 'base') => [fg, bg, false, t], d = new Date(w.resets);
  const until = seg('dim', ` ~${day ? fmtDay(d) + ' ' : ''}${p2(d.getHours())}:${p2(d.getMinutes())}   `);   // ~ 는 "까지", 자리를 아낀다
  if (!rich) return [seg('sub', label + ' '), seg(c, `${w.pct}%`), until];
  const x = w.el == null ? -1 : w.el * LIMIT_METER, m = Math.min(LIMIT_METER - 1, Math.floor(x));   // 눈금이 드는 칸
  const cells = Array.from({ length: LIMIT_METER }, (_, i) => {
    if (i !== m) return meterCell(w.pct / 100, LIMIT_METER, i, () => c);
    const full = (w.pct / 100) * LIMIT_METER - i >= 0.5;   // 눈금 칸은 반 넘게 찼으면 찬 칸으로 본다
    return seg(full ? 'base' : 'text', x - m < 0.5 ? '▏' : '▕', full ? c : 'strip');   // 칸 왼쪽 반이면 왼쪽 끝 선
  });
  return [seg('sub', label + ' '), ...merge(cells), seg(c, ` ${String(w.pct).padStart(3)}%`), until];
}
const limitsSegs = (sys, rich) => [...limitSegs('5시간', sys.five, rich, false), ...limitSegs('주간', sys.week, rich, true)];
// 자동 압축 창: 그 모델의 modelSettings 값, 없으면 최상위 값. 모르면 null (막대를 안 그린다)
function ctxWindow(model, s) {
  const ms = s && s.modelSettings && model && s.modelSettings[model];
  const v = (ms && ms.autoCompactWindow) || (s && s.autoCompactWindow);
  return Number.isFinite(v) && v > 0 ? v : null;
}
const CTX_HOT = 0.8, CTX_METER = 5;   // 압축 창의 80%부터 피치
const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
// a, b: 도우미 usage 답 (pid -> [개인 바이트, CPU ms]), ms: 두 답 사이. CPU %는 작업 관리자처럼 코어 전체 기준
function procUse(a, b, pid, ms, ncpu = os.cpus().length) {
  const y = b && b[pid];
  if (!Array.isArray(y)) return null;
  const x = a && a[pid];
  const cpu = Array.isArray(x) && ms > 0 && y[1] >= x[1] ? Math.round((100 * (y[1] - x[1])) / ms / ncpu) : null;
  return { mem: y[0], cpu };
}

// 카드 하나: h 줄의 segs 배열. 둥근 테두리는 폴더 색(쉬는 카드는 흐리게, 입력 대기는 빨강), 윗변에 번호·폴더·모델과 상태 알약, 아랫변에 기록과 사용량 (12-02)
// 남기는 순서(사양 「배치와 누르기」): 윗변, 아랫변, 최근 친 것, 말 첫 줄, 지금 도구, 이번 요청 도구 수, 앞의 친 것 둘, 말 나머지
const CAP = ['', ''];   // 알약 양끝 (Powerline 둥근 끝, WT 가 폰트 대신 직접 그린다)
const CTX_RAMP = [[0, 'ctx'], [0.5, 'ctx'], [0.8, 'hot'], [1, 'red']];   // ctx 막대: 하늘에서 피치, 빨강 (압축 창 80%부터 피치)
function cardLines(r, i, cw, h, now = Date.now()) {
  const g = r.group || 'busy', rest = g === 'rest';
  // 테두리 왼쪽(╭─ │ ╰─)만 폴더 색, 나머지는 흐린 회색. 입력 대기는 테두리 전체가 빨강
  // 폴더 색을 다 두르지 않는 것은 repo_fund·업무·bondswap 탭 색이 상태 색과 같아서다 (빨강 테두리가 입력 대기로 읽힌다)
  const own = tabColors[String(r.folder).toLowerCase()] || 'dim';
  const fl = g === 'waiting' ? 'red' : rest ? mix(own, 'card', 0.55) : own;
  const fc = g === 'waiting' ? 'red' : mix('dim', 'card', rest ? 0.6 : 0.3);
  const F = (t) => [fc, 'card', false, t], L = (t) => [fl, 'card', false, t], S = (fg, t, bg = 'card') => [fg, bg, false, t];
  const sw = (ss) => ss.reduce((a, s) => a + width(s[3]), 0), iw = cw - 4;   // 안쪽 글 폭: '│ ' 과 ' │' 을 뺀다

  // 윗변: ╭─ 1 폴더 모델 ──── (상태) 3분 ─╮
  let label = LABEL[g];
  if (g === 'waiting') label = { 질문: '질문 대기', '계획 확인': '계획 확인', 허락: '허락 대기' + (r.toolName ? ' ' + r.toolName : '') }[r.waitKind] || label;
  if (g === 'waiting' && r.waitingFor) label += ' ' + oneLine(r.waitingFor, 20);
  if (g === 'busy' && r.status !== 'busy') label += ` (${r.status === 'shell' ? '셸 명령' : r.status})`;
  if (g === 'busy') label = spinFrame(now) + ' ' + label;   // 화면에서 움직이는 것은 이것과 곰
  const pillBg = { waiting: 'red', mine: 'yellow', busy: 'strip' }[g];
  const pill = rest ? [S('dim', ' ' + (h <= 2 ? 'zZ' : label))]   // 선반 위 쉬는 카드: 선반 제목이 이미 "쉬는 중"
    : [S(pillBg, CAP[0]), [g === 'busy' ? 'green' : 'onFill', pillBg, true, label], S(pillBg, CAP[1])];
  const right = [...pill, S('dim', (r.age ? ' ' + r.age : '') + ' ')];
  const left = ` ${r.tab === null ? '-' : i < 9 ? i + 1 : ' '} ${r.folder} `.replace(CTRL, ' ');
  const model = r.model ? shortModel(r.model) + ' ' : '';
  const roomL = cw - 5 - sw(right);   // ╭─ 와 ─╮ 넷, 가운데 선은 한 칸 이상
  const lt = width(left) > roomL ? cut(left, roomL) : left;
  const mt = model && width(lt) + width(model) <= roomL ? model : '';   // 모자라면 모델부터 뺀다
  const top = [L('╭─'), [rest ? 'dim' : 'text', 'card', !rest, lt], S(g === 'busy' ? 'model' : 'dim', mt),
    F('─'.repeat(Math.max(1, cw - 4 - width(lt) - width(mt) - sw(right)))), ...right, F('─╮')];

  const P = (r.prompts || []).slice(-PROMPTS);
  // Claude 말의 마크다운 표시(굵게, 코드, 제목, 인용)는 터미널에서 그대로 보여 지운다
  const unmd = (l) => l.replace(/\*\*|`/g, '').replace(/^\s*(?:[#>]+\s*)+/, '');
  const said = r.said ? r.said.split(/\n+/).map(unmd).filter((l) => l.trim()).slice(0, 4).map((l) => oneLine(mask(l), 400)) : r.empty ? [r.empty] : [];
  const col = (c) => (rest ? 'dim' : c);
  const item = (pos, c, text) => ({ pos, fg: col(c), text });   // pos: 그리는 자리 (도구 0, 도구 수 0.5, 친 것 1~3, 말 10~)
  const pPrompt = (k) => item(1 + k, k === P.length - 1 ? 'text' : 'sub', '> ' + oneLine(mask(P[k].text), 400));
  const tl = rest ? '' : Object.entries(r.tools || {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, k]) => `${n} ${k}`).join('  ');
  const prio = [];
  if (P.length) prio.push(pPrompt(P.length - 1));
  if (said.length) prio.push(item(10, 'sub', '  ' + said[0]));
  if (g === 'busy' && r.tool) prio.push(item(0, 'blue', '지금 ' + mask(r.tool)));
  if (tl) prio.push(item(0.5, 'dim', '이번 요청 ' + tl));
  for (let k = P.length - 2; k >= 0; k--) prio.push(pPrompt(k));
  said.slice(1).forEach((l, k) => prio.push(item(11 + k, 'sub', '  ' + l)));
  const side = (segs) => [L('│ '), ...segs, F(' │')];
  const body = prio.slice(0, Math.max(0, h - 2)).sort((a, b) => a.pos - b.pos).map((e) => side([S(e.fg, pad(e.text, iw))]));
  while (body.length < h - 2) body.push(side([S(null, ' '.repeat(iw))]));

  // 아랫변: ╰─ devlog 12-01  할 일 3  기한 1 ──── ctx ▰▰ 115k  CPU 3%  734MB ─╯
  const d = ((r.devlog || '').match(/(?:\d{4}-)?(\d{2}-\d{2})/) || [])[1];
  const nDue = (r.due || []).length, tail = r.partial ? '  기록이 길어 일부만' : '';
  const b = nDue ? `  기한 ${nDue}` : '';
  const foot = ` devlog ${d || '없음'}  할 일 ${r.open || 0}`;
  // 오른쪽: 컨텍스트, 이 세션 claude.exe 의 CPU(1% 이상)와 메모리(1GB부터 피치), 재시작 표시 (사양 「화면」)
  // 자리가 모자라면 CPU, 막대, 컨텍스트, 재시작, 메모리 순으로 뺀 판을 쓴다
  const u = r.usage;
  const ctxHot = !rest && r.ctx && r.ctxMax && r.ctx >= CTX_HOT * r.ctxMax;
  const ctxC = rest ? 'dim' : ctxHot ? 'hot' : 'ctx';   // 숫자는 statusline ctx 와 같은 하늘색
  const ctxS = r.ctx ? [S('dim', '  ctx '), S(ctxC, fmtTok(r.ctx))] : [];
  const ctxM = r.ctx && r.ctxMax ? [S('dim', '  ctx '), ...meter(r.ctx / r.ctxMax, CTX_METER, rest ? () => 'dim' : (p) => ramp(CTX_RAMP, p)), S(ctxC, ' ' + fmtTok(r.ctx))] : ctxS;
  const cpu = u && u.cpu >= 1 ? [S('dim', `  CPU ${u.cpu}%`)] : [];
  const mem = u ? [S('dim', '  '), S(!rest && u.mem >= HOT.mem ? 'hot' : 'dim', fmtMem(u.mem))] : [];
  const mark = u && resting(r) && u.mem >= HOT.mem ? [S('hot', ' 재시작')] : [];   // 쉬는데 메모리가 크면 손으로 다시 열 만하다. 쉬는 카드도 이것만은 피치
  const lw = width(foot) + width(b) + width(tail);
  // 오른쪽 글은 앞 빈칸 둘을 하나로 줄인다 (가운데 선 양옆에 빈칸 하나씩)
  const trim = (x) => (x.length ? [[x[0][0], x[0][1], x[0][2], x[0][3].replace(/^ {2}/, ' ')], ...x.slice(1)] : x);
  const rt = [[...ctxM, ...cpu, ...mem, ...mark], [...ctxM, ...mem, ...mark], [...ctxS, ...mem, ...mark], [...mem, ...mark], mem, []]
    .map(trim).find((x) => 2 + lw + 2 + sw(x) + (x.length ? 3 : 2) <= cw) || [];
  // 왼쪽 글만으로도 넘치면 잘라 넣는다. 기한 지난 일은 카드가 물러나도 빨강
  const lsegs = 2 + lw + 2 + 2 <= cw ? [S('dim', foot), S('red', b), S('dim', tail)] : [S('dim', cut(foot, Math.max(0, cw - 5)))];
  const bottom = [L('╰─'), ...lsegs, F(' ' + '─'.repeat(Math.max(0, cw - 3 - sw(lsegs) - sw(rt) - (rt.length ? 3 : 2)))), ...rt, F(rt.length ? ' ─╯' : '─╯')];
  return [top, ...body, bottom];
}

// rows 를 W×H 칸 화면으로. cards[i] 는 rows[i] 가 차지한 사각형(끝 칸 포함), 안 들어간 카드는 hidden 으로 센다
// shortcut: H 가 9 미만이면 줄 수가 H 를 넘는다. 창이 그만큼 낮으면 쓸 수 없다고 본다
// sys: PC 사용량 { cpu: % 또는 null, used, total: 바이트 } (없으면 시계만)
function layout(rows, W, H, note, sys, now = Date.now()) {
  const cols = Math.min(4, Math.max(1, Math.floor((W + 2) / 58)));
  const cw = Math.floor((W - 2 * (cols - 1)) / cols);
  const n = rows.length;
  // 쉬는 카드는 아래 선반에 두 줄로 접고 지금 볼 카드(입력 대기, 내 차례, 일하는 중)가 큰 자리를 쓴다 (12-02 "이쁘게")
  // 번호는 그대로 탭 순서다. 창이 낮아 큰 카드가 4줄 밑으로 내려가면 선반 없이 옛 격자 하나로 그린다
  const act = [], nap = [];
  rows.forEach((r, i) => (r.group === 'rest' ? nap : act).push(i));
  const shelfRows = Math.ceil(nap.length / cols), shelfH = nap.length ? 1 + 3 * shelfRows : 0;
  const needA = Math.ceil(act.length / cols);
  let hA = needA ? Math.min(14, Math.floor((H - 3 - shelfH) / needA) - 1) : 0;
  const shelf = nap.length > 0 && (!needA || hA >= 4) && H - 3 - shelfH >= (needA ? 0 : 2);
  const big = shelf ? act : rows.map((_, i) => i);
  const need = Math.max(1, Math.ceil(big.length / cols));
  let vis = need, h = shelf ? hA : Math.floor((H - 3) / need) - 1;
  if (!shelf && h < 4) { vis = Math.max(1, Math.floor((H - 4) / 5)); h = Math.max(4, Math.floor((H - 4) / vis) - 1); }
  h = Math.min(14, h);
  const shown = Math.min(big.length, vis * cols), hidden = big.length - shown;

  const cnt = {};
  for (const g of ['waiting', 'mine', 'busy', 'rest']) cnt[g] = rows.filter((r) => r.group === g).length;
  const head = [['text', 'base', true, ' 세션 보드'], gap(3)];
  [['waiting', 'red'], ['mine', 'yellow'], ['busy', 'green'], ['rest', 'dim']].forEach(([g, c]) => {
    if (g === 'waiting' && !cnt[g]) return;   // 입력 대기는 있을 때만 (11-30 사용자 "없어도 될듯")
    head.push(['sub', 'base', false, LABEL[g] + ' '], [cnt[g] ? c : 'dim', 'base', false, String(cnt[g])], gap(2));
  });
  const t = new Date();
  const clock = `${fmtDay(t)} ${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())} `;
  // PC 사용량과 한도는 시계 앞에. 자리가 모자라면 CPU 틱 차트, 막대(숫자만), 5시간 한도, 주간 한도, 사용량 순으로 뺀다
  const used = head.reduce((a, s) => a + width(s[3]), 0), sw = (ss) => ss.reduce((a, s) => a + width(s[3]), 0);
  const use = sys ? [[...usageSegs(sys, true), ...limitsSegs(sys, true)], [...usageSegs(sys, true, false), ...limitsSegs(sys, true)],
    [...usageSegs(sys, false), ...limitsSegs(sys, false)], [...usageSegs(sys, false), ...limitSegs('주간', sys.week, false, true)], usageSegs(sys, false)]
    .find((u) => used + 1 + sw(u) + width(clock) <= W) : null;
  if (use) head.push(gap(W - used - sw(use) - width(clock)), ...use, ['dim', 'base', false, clock]);
  else if (used + 1 + width(clock) <= W) head.push(gap(W - used - width(clock)), ['dim', 'base', false, clock]);

  // cards[i] 는 rows[i] 자리 (그리지 않은 카드는 비어 있다)
  const blank = line([], W), lines = [line(head, W), blank], cards = new Array(n);
  // gw: 격자가 쓰는 폭 (선반 옆에 곰이 앉으면 그만큼 좁다)
  const grid = (idxs, ch, gw = W) => {
    const cg = gw === W ? cw : Math.floor((gw - 2 * (cols - 1)) / cols), bl = gw === W ? blank : line([], gw);
    for (let r0 = 0; r0 * cols < idxs.length; r0++) {
      const y0 = lines.length, group = [];
      for (let c = 0; c < cols && r0 * cols + c < idxs.length; c++) {
        const idx = idxs[r0 * cols + c], x0 = c * (cg + 2);
        cards[idx] = { x0, y0, x1: x0 + cg - 1, y1: y0 + ch - 1 };
        group.push(cardLines(rows[idx], idx, cg, ch, now));
      }
      for (let j = 0; j < ch; j++) {
        const segs = [];
        group.forEach((cl, k) => { if (k) segs.push(gap(2)); segs.push(...cl[j]); });
        lines.push(line(segs, gw));
      }
      lines.push(bl);
    }
  };
  if (!n) lines.push(line([['dim', 'base', false, ' 열린 세션이 없다']], W));
  else if (!big.length) lines.push(line([['dim', 'base', false, ' 지금 볼 세션이 없다. 다들 쉬는 중']], W), blank);
  grid(big.slice(0, shown), h);
  // 픽셀 곰 자리: 선반이 있으면 선반 오른쪽 아래(선반보다 키가 크면 선반 위 빈 줄까지), 없으면 아랫줄 위 빈 줄. 둘 다 안 되면 아랫줄 오른쪽 끝에 글자 얼굴
  const petShelf = n > 0 && shelf && Math.floor((W - PET_W - 2 * (cols - 1)) / cols) >= 30 && Math.max(lines.length, H - 1 - shelfH) + shelfH - lines.length >= PET_H;
  if (shelf) {
    while (lines.length < H - 1 - shelfH) lines.push(blank);   // 선반은 바닥에 붙인다
    const gw = petShelf ? W - PET_W : W, s0 = lines.length;
    lines.push(line([['dim', 'base', false, ` 쉬는 중 ${nap.length}`]], gw));
    grid(nap, 2, gw);
    if (petShelf) {
      const y0 = lines.length - PET_H;
      for (let y = s0; y < y0; y++) lines[y] += line([], PET_W);
      petLines(cnt, now).forEach((pl, k) => { const y = y0 + k; lines[y] = y >= s0 ? lines[y] + line(pl, PET_W) : line([gap(W - PET_W), ...pl], W); });
    }
  }
  const foot0 = H - (hidden ? 2 : 1);
  const petPad = n > 0 && !shelf && W >= PET_W + 20 && foot0 - lines.length >= PET_H;
  while (lines.length < foot0) lines.push(blank);
  if (petPad) petLines(cnt, now).forEach((pl, k) => { lines[foot0 - PET_H + k] = line([gap(W - PET_W), ...pl], W); });
  if (hidden) lines.push(line([['dim', 'base', false, ` 아래 ${hidden}개 더`]], W));
  // 맨 아랫줄 오른쪽 끝에 글자 얼굴 (빈 자리에 앉힌다. 알림이 길면 알림을 자른다)
  const cat = n && !petShelf && !petPad ? mascot(cnt) + ' ' : '', help = ' 숫자 키나 클릭으로 그 세션 탭  q 끝', nt = note ? '  ' + note : '';
  const room = Math.max(0, W - width(cat) - width(help));
  lines.push(line([['dim', 'base', false, help], ['text', 'base', false, pad(width(nt) > room ? cut(nt, room) : nt, room)], ['limit', 'base', true, cat]], W));
  return { lines, cards, hidden };
}

const hit = (cards, x, y) => cards.findIndex((c) => c && x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1);

// --once 출력. 끝에 줄바꿈을 붙이면 터미널에서 한 줄이 더 밀려 맨 윗줄이 사라진다
const renderOnce = (rows, W, H, note, sys) => layout(rows, W, H, note, sys).lines.join('\n');

// 눌러서 한 알림은 5초 뒤 다음 그리기에서 지운다. 도우미·형식 경고는 따로 있어 남는다
const NOTE_MS = 5000;
const liveNote = (n, now) => (n.text && now - n.at <= NOTE_MS ? n.text : '');

// 탭 목록 읽기. 도우미가 안 답하면 '도우미 응답 없음', 답이 배열 JSON 이 아니면(error ...) '탭을 읽을 수 없다' (E22)
async function readTabs(ask) {
  let a;
  try { a = await ask('tabs'); } catch { return { tabs: null, note: '도우미 응답 없음' }; }
  try { const v = JSON.parse(a); if (Array.isArray(v)) return { tabs: v, note: '' }; } catch {}
  return { tabs: null, note: '탭을 읽을 수 없다' };
}

// 누르는 순간 탭 목록을 다시 받아 맞춘 뒤 select 를 보낸다 (옛 목록의 win/idx 로 엉뚱한 탭에 가지 않게)
// E17: 제목이 바뀌었거나 ccs 로 쪼갠 칸, claude -c·-r 로 이어 연 세션은 못 찾는다
async function focus(ask, raw, r) {
  const q = await readTabs(ask);
  if (!q.tabs) return { msg: `${r.folder}: ${q.note}` };
  const m = (order(raw, q.tabs).find((x) => x.pid === r.pid) || {}).tab;
  if (!m) return { tabs: q.tabs, msg: `${r.folder}: 맞는 탭이 없다 (탭 제목이 폴더 이름과 다르거나, ccs 칸, 이어 연 세션)` };
  const a = await ask(selectLine(m, q.tabs));
  return { tabs: q.tabs, msg: a === 'ok' ? `${r.folder} 탭으로 감` : a };
}

// 그려지지 않은 카드에는 번호가 없으니 키도 듣지 않는다
const pick = (cards, k) => (k.key ? (cards[k.key - 1] ? k.key - 1 : -1) : hit(cards, k.click.x, k.click.y));

// 세션마다 프롬프트 위 띠(session-band 모드)가 읽는 요약. 보드가 돌 때만 10초마다 새로 쓴다 (모드는 30초 넘게 묵으면 안 그린다)
// 상태와 폴더만 담는다 (친 글·말은 안 넣는다). 반쯤 쓴 파일을 읽지 않게 옆 파일에 쓰고 바꿔 단다
const STATE = path.join(CLAUDE, 'cache', 'board-state.json');
function writeState(rows, file = STATE, now = Date.now()) {
  const tmp = `${file}.${process.pid}.tmp`;
  const data = { at: now, rows: rows.map((r) => ({ sessionId: r.sessionId || null, pid: r.pid, folder: r.folder, group: r.group, wait: r.waitKind || null, since: r.since || null })) };
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, file); }
  catch { try { fs.unlinkSync(tmp); } catch {} }   // 읽는 쪽이 잡고 있으면 이번 주기만 건너뛴다
}

// 던지는 일을 알림으로 바꿔 터미널 모드가 켜진 채 죽지 않게 한다
const guard = (fn, onErr) => async (...a) => { try { await fn(...a); } catch (e) { onErr(e); } };

function watch(themeNote) {
  const out = process.stdout, tty = process.stdin.isTTY;
  const helper = createHelper({ command: 'pwsh', args: ['-NoProfile', '-NoLogo', '-File', path.join(__dirname, 'board-focus.ps1')] });
  let rows = [], raw = [], tabs = null, cards = [], helperNote = '', note = { text: themeNote || '', at: Date.now() }, drawing = false, restored = false;
  let sys = sysUse(), cpuPrev = cpuTimes(), usePrev = null, useAt = 0;
  const cpuHist = [];
  const paste = { paste: false };
  let painted = 0;
  const paint = () => {
    const now = Date.now();
    const t = layout(rows, Math.max(20, out.columns || 100), Math.max(9, out.rows || 40), [rows.note, helperNote, liveNote(note, now)].filter(Boolean).join('  '), sys, now);
    cards = t.cards; painted = now;
    // 동기화 출력(DEC 2026): WT 가 한 화면을 다 받은 뒤 한 번에 그려 스피너·곰이 돌 때 깜박이지 않는다. 모르는 터미널은 무시한다
    out.write('\x1b[?2026h\x1b[H' + t.lines.join('\n') + '\x1b[?2026l');
  };
  const say = (s) => { note = { text: s, at: Date.now() }; paint(); };
  const fail = (m) => (e) => { try { say(m + e.message); } catch { try { out.write('\x1b[H\x1b[0m' + oneLine(m + e.message, 200)); } catch {} } };
  // 어떻게 끝나든(throw, stdout 오류 포함) 터미널 모드를 되돌린다
  const restore = () => {
    if (restored) return; restored = true;
    try { if (tty) out.write('\x1b[?2004l\x1b[?7h\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l'); } catch {}
    helper.close();
  };
  process.on('exit', restore);
  for (const sg of ['SIGTERM', 'SIGHUP']) process.on(sg, () => process.exit(0));
  out.on('error', () => process.exit(0));
  const draw = guard(async () => {
    if (drawing) return;
    drawing = true;
    try {
      helperNote = '';
      const q = await readTabs((l) => helper.ask(l));
      if (q.tabs) tabs = q.tabs; else helperNote = q.note;   // 한 번 실패해도 지난 탭 목록으로 순서를 지킨다
      const pids = sessionPids(CLAUDE);
      let procs = null;
      if (pids.length) try { procs = JSON.parse(await helper.ask('procs ' + pids.join(','))); } catch { helperNote = helperNote || '도우미 응답 없음'; }
      raw = collect({ procs, fetchOfficial });
      let use = null;
      if (pids.length) try { use = JSON.parse(await helper.ask('usage ' + pids.join(','))); } catch {}   // 못 받으면 카드에 사용량만 안 나온다
      const at = Date.now(), cpuNow = cpuTimes();
      const cpu = cpuPct(cpuPrev, cpuNow);
      if (cpu != null) { cpuHist.push(cpu); if (cpuHist.length > SPARK) cpuHist.shift(); }
      sys = { ...sysUse(cpu, [...cpuHist]), ...readLimits() };
      rows = (tabs ? order(raw, tabs) : raw).map((r) => ({ ...r, usage: procUse(usePrev, use, r.pid, at - useAt) }));
      cpuPrev = cpuNow; usePrev = use; useAt = at;
      rows.note = raw.note;
      writeState(rows);
      paint();
    } finally { drawing = false; }
  }, fail('그리기 오류: '));
  const go = lastOnly(async (i) => {
    const r = rows[i];
    if (!r) return;
    if (r.tab === undefined) return say(`${r.folder}: 탭 목록을 아직 못 받았다`);
    say(`${r.folder} 찾는 중`);
    try { const f = await focus((l) => helper.ask(l), raw, r); if (f.tabs) tabs = f.tabs; say(f.msg); }
    catch (e) { helperNote = e.message; say(`${r.folder}: 탭으로 못 감`); }
  }, fail('오류: '));
  const quit = () => process.exit(0);
  // 대체 화면, 자동 줄바꿈 끔, 커서 숨김, 마우스 클릭 받기, 붙여넣기 표시 켬
  if (tty) { process.stdin.setRawMode(true); out.write('\x1b[?1049h\x1b[?7l\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[?2004h'); }
  process.stdin.on('data', (d) => {
    const k = parseInput(paste, d);
    if (!k) return;
    if (k.quit) return quit();
    const i = pick(cards, k);
    if (i >= 0) go(i);
  });
  out.on('resize', paint);
  draw();
  setInterval(draw, 10000);
  // 다시 그리기만(자료는 다시 안 읽는다): 일하는 세션이 있으면 스피너 따라 SPIN_MS 마다, 없으면 곰·시계 따라 0.5초마다
  setInterval(() => {
    if (drawing || (!rows.some((r) => r.group === 'busy') && Date.now() - painted < 500)) return;
    try { paint(); } catch {}
  }, SPIN_MS);
}

function main() {
  const argv = process.argv.slice(2), has = (f) => argv.includes(f);
  const val = (f, d) => { const v = Number(argv[argv.indexOf(f) + 1]); return has(f) && v > 0 ? v : d; };
  const tn = has('--theme') ? argv[argv.indexOf('--theme') + 1] : process.env.BOARD_THEME;
  const applied = setTheme(tn);
  loadColors();
  if (has('--json')) {
    process.stdout.write(JSON.stringify(collect(), null, 1));
  } else if (has('--once')) {
    // shortcut: 도우미를 안 띄워 탭 순서와 pid 재사용 검사가 없다. 시험·캡처용이라 시작 시각 순으로 그린다
    const rows = collect();
    process.stdout.write(renderOnce(rows, val('--cols', process.stdout.columns || 120), val('--rows', process.stdout.rows || 37), rows.note, { ...sysUse(), ...readLimits() }));
  } else if (has('--watch')) {
    watch(tn && applied !== tn ? '모르는 테마: ' + tn : '');
  } else {
    console.error('usage: node board.js --json | --once [--cols N] [--rows N] | --watch [--theme 이름]');
    process.exit(2);
  }
}

module.exports = { typedPrompt, readTail, readMemory, collect, fit, layout, width, pad, hit, matchTab, order, parseInput, selectLine, createHelper, lastOnly, renderOnce, sessionPids, readTabs, focus, pick, guard, liveNote, setTheme, THEMES, loadColors, shortModel, fmtMem, cpuTimes, cpuPct, procUse, spark, usageSegs, limitOf, readLimits, ctxWindow, fmtTok, spinFrame, writeState, petLines, petMood, meter, ramp, mix, waitKind };
if (require.main === module) main();
