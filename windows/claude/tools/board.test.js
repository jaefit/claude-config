const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { typedPrompt, readTail, collect, layout, width, pad, hit, matchTab, order, parseInput, selectLine, createHelper, lastOnly, renderOnce, readTabs, focus, pick, guard, liveNote, setTheme, THEMES } = require('./board.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'board-test-'));
const strip = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
const TS = '2026-11-21T00:00:00Z';
const user = (text, extra) => JSON.stringify({ type: 'user', timestamp: TS, message: { role: 'user', content: text }, ...extra }) + '\n';
const asst = (text) => JSON.stringify({ type: 'assistant', timestamp: TS, message: { content: [{ type: 'text', text }] } }) + '\n';
// 정확히 bytes 바이트인 쓸모없는 줄들 (bytes >= 25)
const mk = (len) => `{"type":"system","p":"${'x'.repeat(len - 25)}"}\n`;
const filler = (bytes) => { let o = ''; while (bytes >= 2000) { o += mk(1000); bytes -= 1000; } return o + mk(bytes); };

// ---- T1
test('typedPrompt: 친 글, 명령, 붙여넣기', () => {
  assert.equal(typedPrompt({ type: 'user', message: { content: '  안녕 반가워 ' } }), '안녕 반가워');
  assert.equal(typedPrompt({ type: 'user', message: { content: [{ type: 'text', text: '배열형' }] } }), '배열형');
  assert.equal(typedPrompt({ type: 'user', message: { content: '<command-name>/foo</command-name><command-args>bar baz</command-args>' } }), '/foo bar baz');
  assert.equal(typedPrompt({ type: 'user', message: { content: '<pasted_content id="1">긴 글</pasted_content>' } }), '[붙여넣기]');
});

test('typedPrompt: 친 글이 아닌 기록은 null (E13)', () => {
  const m = (content, extra) => ({ type: 'user', message: { content }, ...extra });
  assert.equal(typedPrompt(m([{ type: 'tool_result', content: 'x' }])), null);
  assert.equal(typedPrompt(m('메타', { isMeta: true })), null);
  assert.equal(typedPrompt(m('요약이다', { isCompactSummary: true })), null);
  assert.equal(typedPrompt(m('Another Claude session sent a message: hi')), null);
  assert.equal(typedPrompt(m('[Image: a.png]')), null);
  assert.equal(typedPrompt(m('<system-reminder>x</system-reminder>')), null);
});

test('readTail: 1MB 경계에 걸친 줄', () => {
  const f = path.join(tmp(), 'a.jsonl');
  const P = user('경계에 걸친 요청');
  // 끝에서 1MB 지점이 P 안에 오도록 뒤를 채운다
  fs.writeFileSync(f, filler(300000) + user('앞 요청') + filler(5000) + P + filler((1 << 20) - 30));
  assert.deepEqual(readTail(f).prompts.map((p) => p.text), ['앞 요청', '경계에 걸친 요청']);
});

test('readTail: 1MB 경계가 한글 3바이트 글자 안에 걸려도 깨지지 않는다', () => {
  const P = user('가'.repeat(100));
  for (const off of [150, 151, 152]) {   // 한글은 88~388바이트 구간
    const f = path.join(tmp(), `k${off}.jsonl`);
    fs.writeFileSync(f, filler(300000) + P + filler((1 << 20) - Buffer.byteLength(P) + off));
    assert.deepEqual(readTail(f).prompts.map((p) => p.text), ['가'.repeat(100)], 'off ' + off);
  }
});

test('readTail: 줄바꿈 없는 한 줄뿐인 기록, 나중에 완성되면 읽는다 (11)', () => {
  const f = path.join(tmp(), 'one.jsonl');
  fs.writeFileSync(f, '{"type":"user","message":{"content":"쓰는 중인 줄');
  assert.equal(readTail(f).prompts.length, 0);
  fs.appendFileSync(f, '"},"timestamp":"t"}\n');
  assert.deepEqual(readTail(f).prompts.map((p) => p.text), ['쓰는 중인 줄']);
});

test('readTail: 40만 자 넘는 줄 건너뛰기, isSidechain 제외', () => {
  const f = path.join(tmp(), 'b.jsonl');
  fs.writeFileSync(f, user('보통') + user('x'.repeat(450000)) + user('곁가지', { isSidechain: true }) + asst('마지막 말'));
  const t = readTail(f);
  assert.deepEqual(t.prompts.map((p) => p.text), ['보통']);
  assert.equal(t.said, '마지막 말');
});

// ---- T2
test('width 표', () => {
  for (const [s, n] of [['a', 1], ['가', 2], ['😀', 2], ['✳', 1], ['…', 1], ['>', 1], ['\x1b[1m가\x1b[0m', 2],
  ['✅', 2], ['❌', 2], ['✨', 2], ['⭐', 2], ['⌚', 2], ['⏩', 2], ['⏳', 2], ['❤\ufe0f', 2], ['\ufe0f', 0], ['a\u200db', 2], ['e\u0301', 1]]) assert.equal(width(s), n, s);
  assert.equal(pad('a\tb', 5), 'a b  ');
  assert.equal(width(pad('가나다라', 5)), 5);
});

const mkRow = (o) => ({ folder: 'f', group: 'busy', status: 'busy', age: '1분', prompts: [], said: null, tool: null, devlog: null, open: 0, due: [], ...o });
const nine = () => Array.from({ length: 9 }, (_, i) => mkRow({ folder: 'proj' + i, prompts: [{ text: '요청 ' + i }], said: '말 ' + i }));

test('열 수', () => {
  for (const [W, cols] of [[190, 3], [120, 2], [50, 1], [400, 4]]) {
    const xs = new Set(layout(nine(), W, 100, '').cards.map((c) => c.x0));
    assert.equal(xs.size, cols, 'W=' + W);
  }
});

test('세션 9개 W=190 H=37 (E1)', () => {
  const t = layout(nine(), 190, 37, '');
  assert.equal(t.cards.length, 9);
  assert.equal(t.hidden, 0);
  assert.equal(t.lines.length, 37);
  for (const c of t.cards) { assert.equal(c.x1 - c.x0 + 1, 62); assert.equal(c.y1 - c.y0 + 1, 10); }
  for (const a of t.cards) for (const b of t.cards) {
    if (a !== b) assert.ok(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0, '겹침');
  }
  for (const l of t.lines) assert.equal(width(l), 190);
});

test('세션 20개 W=120 H=20 (E2)', () => {
  const rows = Array.from({ length: 20 }, (_, i) => mkRow({ folder: 'p' + i }));
  const t = layout(rows, 120, 20, '');
  assert.ok(t.lines.length <= 20);
  assert.equal(t.cards.filter(Boolean).length + t.hidden, 20);   // cards[i] 는 rows[i] 자리, 그리지 않은 카드는 비어 있다
  assert.ok(t.hidden > 0);
  // 사양 「배치와 누르기」: "아래 N개 더"는 아랫줄 바로 앞 (계획은 마지막 줄이라 했으나 사양을 따른다)
  assert.match(strip(t.lines[t.lines.length - 2]), new RegExp(`아래 ${t.hidden}개 더`));
  for (const l of t.lines) assert.equal(width(l), 120);
});

test('남기는 순서', () => {
  const r = mkRow({ tool: 'Bash: 도구', prompts: [{ text: 'P1' }, { text: 'P2' }, { text: 'P3' }], said: 'S1\nS2\nS3\nS4' });
  const show = (H) => layout([r], 62, H, '').lines.map(strip);
  const a = show(8).slice(2, 6);   // 높이 4
  assert.match(a[0], /f/);
  assert.match(a[1], /P3/);
  assert.match(a[2], /S1/);
  assert.match(a[3], /devlog/);
  assert.ok(!show(8).join('\n').match(/Bash|P2|S2/));
  const b = show(9).slice(2, 7);   // 높이 5
  assert.match(b[1], /Bash/);
  assert.match(b[2], /P3/);
  assert.match(b[3], /S1/);
  assert.ok(!show(9).join('\n').match(/P2|S2/));
});

// 테두리 색: 폴더 색이 없으면 dim, 쉬는 카드는 카드 바탕 쪽으로 흐린 색
const fgOf = (hex) => '38;2;' + [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(';');
test('윗변 상태 알약 색과 둥근 테두리 (12-02)', () => {
  const { mix } = require('./board.js');
  const card = (group) => layout([mkRow({ group, prompts: [{ text: '요청' }], said: '말', due: [] })], 62, 8, '').lines.slice(2, 6);
  assert.match(card('waiting')[0], /48;2;243;139;168/);
  assert.match(card('mine')[0], /48;2;249;226;175/);
  assert.match(card('busy')[0], /48;2;49;50;68/);
  assert.ok(card('waiting')[1].startsWith('\x1b[0;38;2;243;139;168;48;2;24;24;37m│'));   // 입력 대기는 테두리도 빨강
  const rest = card('rest').join('\n'), frame = [fgOf(mix('dim', 'card', 0.55)), fgOf(mix('dim', 'card', 0.6))];
  assert.ok(!/48;2;(243;139;168|249;226;175|49;50;68)/.test(rest));
  for (const m of rest.match(/38;2;\d+;\d+;\d+/g)) assert.ok(m === '38;2;127;132;156' || frame.includes(m), m);
  assert.ok(card('busy')[1].includes(fgOf(mix('dim', 'card', 0.3)) + ';48;2;24;24;37m │'));   // 오른쪽 테두리는 회색
  const s = card('busy').map(strip);
  assert.match(s[0], /^╭─ 1 f ─+[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] 일하는 중 1분 ─╮$/);
  assert.match(s[1], /^│ > 요청 +│$/);
  assert.match(s[2], /^│ {3}말 +│$/);
  assert.match(s[3], /^╰─ devlog 없음  할 일 0 ─+╯$/);
  for (const l of s) assert.equal(width(l), 62);
});

test('hit', () => {
  const { cards } = layout(nine(), 190, 37, '');
  assert.equal(hit(cards, cards[4].x0 + 3, cards[4].y0 + 2), 4);
  assert.equal(hit(cards, cards[0].x0, cards[0].y0), 0);
  assert.equal(hit(cards, cards[1].x0 - 1, cards[1].y0 + 2), -1);   // 카드 사이 칸
  assert.equal(hit(cards, 5, 0), -1);                              // 맨 윗줄
  assert.equal(hit(cards, cards[3].x0 + 1, cards[3].y0 - 1), -1);   // 카드 사이 줄
  assert.equal(hit(cards, cards[0].x1 + 1, cards[0].y0 + 2), -1);   // 카드 오른쪽 바로 옆, 틈 안
});

// ---- T3
const claudeDir = () => { const d = tmp(); fs.mkdirSync(path.join(d, 'sessions')); fs.mkdirSync(path.join(d, 'projects', 'slug'), { recursive: true }); return d; };
const putSession = (d, pid, o) => fs.writeFileSync(path.join(d, 'sessions', pid + '.json'),
  JSON.stringify({ pid, sessionId: 'sid' + pid, cwd: 'C:\\x\\dir' + pid, kind: 'interactive', status: 'idle', ...o }));
const NOW = 1800000000000;
const opts = (d) => ({ claudeDir: d, isAlive: () => true, now: NOW });

test('상태 표: 일곱 줄이 네 묶음에 하나씩 (내 차례는 2시간까지)', () => {
  const d = claudeDir();
  [['waiting', NOW], ['idle', NOW - 600e3], ['idle', NOW - 5400e3], ['idle', NOW - 10800e3], ['busy', NOW], ['shell', NOW], ['xyz', NOW]]
    .forEach(([status, at], i) => putSession(d, 100 + i, { status, statusUpdatedAt: at }));
  const rows = collect(opts(d));
  const g = (s) => rows.find((r) => r.status === s && (s !== 'idle' || r.group === 'mine')).group;
  assert.equal(rows.length, 7);
  assert.equal(rows.filter((r) => r.group === 'mine').length, 2);   // 10분, 1시간 반
  assert.equal(g('waiting'), 'waiting');
  assert.equal(g('idle'), 'mine');
  assert.equal(rows.filter((r) => r.group === 'rest').length, 1);
  assert.equal(g('shell'), 'busy');
  assert.equal(g('xyz'), 'busy');
  const head = strip(layout(rows, 190, 37, '').lines[0]);
  assert.match(head, /입력 대기 1 +내 차례 2 +일하는 중 3 +쉬는 중 1/);
  const h0 = strip(layout(rows.filter((r) => r.group !== 'waiting'), 190, 37, '').lines[0]);
  assert.match(h0, /^ 세션 보드 +내 차례 2 +일하는 중 3/);   // 입력 대기는 있을 때만
});

test('늘어난 부분만 읽는다', () => {
  const f = path.join(tmp(), 'c.jsonl');
  fs.writeFileSync(f, filler(500000) + user('A'));
  const size1 = fs.statSync(f).size;
  assert.equal(readTail(f).bytesRead, size1);
  const add = filler(1 << 20) + user('B');
  fs.appendFileSync(f, add);
  const r2 = readTail(f);
  assert.equal(r2.bytesRead, Buffer.byteLength(add));
  assert.ok(r2.bytesRead <= (1 << 20) + 200);
  assert.deepEqual(r2.prompts.map((p) => p.text), ['A', 'B']);
  assert.equal(readTail(f).bytesRead, 0);
  fs.appendFileSync(f, '{"type":"user","message":{"content":"끝나지 않은 줄');   // 쓰는 중인 줄은 건너뛰고 완성되면 읽는다
  assert.equal(readTail(f).prompts.length, 2);
  fs.appendFileSync(f, '"},"timestamp":"t"}\n');
  assert.deepEqual(readTail(f).prompts.map((p) => p.text).slice(-1), ['끝나지 않은 줄']);
});

test('한도: 친 것이 1개뿐이면 partial', () => {
  const f = path.join(tmp(), 'd.jsonl');
  fs.writeFileSync(f, user('옛1') + user('옛2') + user('옛3') + filler(3 << 20) + user('최근'));
  const t = readTail(f, { maxBack: 1 << 20 });
  assert.equal(t.prompts.length, 1);
  assert.equal(t.partial, true);
  const g = path.join(tmp(), 'e.jsonl');
  fs.writeFileSync(g, user('하나뿐'));
  assert.equal(readTail(g).partial, false);
});

test('sessionId 바뀜 (E12)', () => {
  const d = claudeDir();
  fs.writeFileSync(path.join(d, 'projects', 'slug', 'A.jsonl'), user('첫째'));
  putSession(d, 200, { sessionId: 'A' });
  assert.equal(collect(opts(d))[0].prompts[0].text, '첫째');
  putSession(d, 200, { sessionId: 'B' });
  let r = collect(opts(d))[0];
  assert.equal(r.empty, '아직 기록 없음');
  assert.deepEqual(r.prompts, []);
  fs.writeFileSync(path.join(d, 'projects', 'slug', 'B.jsonl'), user('둘째'));
  r = collect(opts(d))[0];
  assert.equal(r.prompts[0].text, '둘째');
  assert.equal(r.empty, undefined);
});

test('깨진 세션 파일: 세 번째에 빠지고 알린다 (E20)', () => {
  const d = claudeDir();
  putSession(d, 300, {});
  putSession(d, 301, {});
  assert.equal(collect(opts(d)).length, 2);
  fs.writeFileSync(path.join(d, 'sessions', '300.json'), '{"pid":300,"sess');
  for (let i = 0; i < 2; i++) { const r = collect(opts(d)); assert.equal(r.length, 2); assert.equal(r.note, ''); }
  const r = collect(opts(d));
  assert.equal(r.length, 1);
  assert.equal(r[0].pid, 301);
  assert.match(r.note, /300/);
  fs.writeFileSync(path.join(d, 'sessions', '300.json'), JSON.stringify({ pid: 300, sessionId: 's', cwd: 'C:\\x\\dir300', kind: 'interactive', status: 'idle' }));
  assert.equal(collect(opts(d)).length, 2);   // 다시 읽히면 돌아온다
});

test('죽은 pid와 interactive 아닌 세션은 카드가 없다', () => {
  const d = claudeDir();
  putSession(d, 400, {});
  putSession(d, 401, { kind: 'bg' });
  assert.equal(collect({ ...opts(d), isAlive: (p) => p !== 400 }).length, 0);
});

test('BOARD_HIDE', () => {
  const d = claudeDir();
  putSession(d, 500, { cwd: 'C:\\x\\mailbackup' });
  putSession(d, 501, { cwd: 'C:\\x\\Desktop' });
  const old = process.env.BOARD_HIDE;
  process.env.BOARD_HIDE = 'mailbackup';
  try { assert.deepEqual(collect(opts(d)).map((r) => r.folder), ['Desktop']); }
  finally { if (old === undefined) delete process.env.BOARD_HIDE; else process.env.BOARD_HIDE = old; }
});

// ---- T4
const T = (win, idx, title, board = false) => ({ win, idx, title, selected: false, board });
const TABS = [T(0, 0, 'Desktop | Vault', true), T(0, 1, 'market_feed', true), T(0, 2, 'bondswap | fwdcd', true), T(0, 3, 'pwsh in Desktop', true), T(0, 4, 'repo_fund', true), T(0, 5, 'repo_fund', true)];

test('matchTab (E5)', () => {
  assert.deepEqual(matchTab({ folder: 'market_feed' }, TABS, 0), { win: 0, idx: 1, pane: 0 });   // 규칙 1
  assert.deepEqual(matchTab({ folder: 'bondswap_monitor' }, TABS, 0), { win: 0, idx: 2, pane: 0 });   // 규칙 2: _ 앞
  assert.deepEqual(matchTab({ folder: 'fwdcd_monitor' }, TABS, 0), { win: 0, idx: 2, pane: 1 });
  assert.deepEqual(matchTab({ folder: 'Vault' }, TABS, 0), { win: 0, idx: 0, pane: 1 });
  assert.equal(matchTab({ folder: 'Desktop' }, TABS.slice(3, 4), 0), null);   // 'pwsh in Desktop' 은 아니다
  assert.equal(matchTab({ folder: 'bondswap_monitor' }, [T(0, 0, 'bondswap')], 0), null);   // 조각이 하나면 규칙 2 없음
  assert.deepEqual(matchTab({ folder: 'repo_fund' }, TABS, 0), { win: 0, idx: 4, pane: 0 });
  assert.deepEqual(matchTab({ folder: 'repo_fund' }, TABS, 1), { win: 0, idx: 5, pane: 0 });
  assert.equal(matchTab({ folder: 'repo_fund' }, TABS.slice(0, 5), 1), null);
});

test('order: 탭 순서, 못 찾은 것은 시작 시각 순으로 뒤에, 상태가 바뀌어도 그대로', () => {
  const rows = [
    mkRow({ folder: 'repo_fund', pid: 2, startedAt: 2 }), mkRow({ folder: 'market_feed', pid: 1, startedAt: 1 }),
    mkRow({ folder: 'ghost', pid: 5, startedAt: 5 }), mkRow({ folder: 'repo_fund', pid: 4, startedAt: 4 }), mkRow({ folder: 'ghost2', pid: 3, startedAt: 3 })];
  const o = order(rows, TABS);
  assert.deepEqual(o.map((r) => r.pid), [1, 2, 4, 3, 5]);
  assert.deepEqual(o.map((r) => r.tab && r.tab.idx), [1, 4, 5, null, null]);
  const again = order(rows.map((r) => ({ ...r, group: 'rest', status: 'idle' })), TABS);
  assert.deepEqual(again.map((r) => r.pid), [1, 2, 4, 3, 5]);
});

test('못 찾은 카드는 번호 자리에 -', () => {
  const [a, b] = order([mkRow({ folder: 'market_feed', startedAt: 1 }), mkRow({ folder: 'ghost', startedAt: 2 })], TABS);
  const l = layout([a, b], 124, 12, '').lines.map(strip);
  assert.match(l[2], /1 market_feed/);
  assert.match(l[2], /- ghost/);
});

test('parseInput (E16)', () => {
  const st = () => ({ paste: false });
  assert.deepEqual(parseInput(st(), '3'), { key: 3 });
  assert.equal(parseInput(st(), '123'), null);
  assert.equal(parseInput(st(), '3\r'), null);
  assert.equal(parseInput(st(), '0'), null);   // 보기 전용: 번호와 q 말고는 안 듣는다
  assert.deepEqual(parseInput(st(), 'q'), { quit: true });
  assert.deepEqual(parseInput(st(), '\x03'), { quit: true });
  assert.equal(parseInput(st(), '\x1b[200~3\x1b[201~'), null);
  const s = st();   // 조각으로 나뉘어 와도 사이는 전부 버린다
  assert.equal(parseInput(s, '\x1b[200~'), null);
  assert.equal(parseInput(s, '3'), null);
  assert.equal(parseInput(s, 'q'), null);
  assert.equal(parseInput(s, '\x1b[201~'), null);
  assert.deepEqual(parseInput(s, '3'), { key: 3 });   // 끝난 뒤에는 다시 받는다
  assert.deepEqual(parseInput(st(), '\x1b[<0;10;5M'), { click: { x: 9, y: 4 } });
  assert.equal(parseInput(st(), '\x1b[<0;10;5m'), null);   // 뗌
  assert.equal(parseInput(st(), '\x1b[<64;10;5M'), null);   // 휠
});

test('lastOnly: 기다리는 동안 누른 것은 마지막 하나만 (E16)', async () => {
  const seen = []; let release;
  const go = lastOnly((x) => { seen.push(x); return new Promise((r) => { release = r; }); });
  go(1); go(2); go(3);
  assert.deepEqual(seen, [1]);
  release(); await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, [1, 3]);
  release();
});

// 가짜 도우미: 한 줄 받아 한 줄 답한다. hang/die 는 처음 뜬 프로세스만 그렇게 굴고 다시 뜬 것은 정상이다
const ascii = (x) => JSON.stringify(x).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const fakeHelper = (mode) => {
  const dir = tmp(), f = path.join(dir, 'fake.js');
  fs.writeFileSync(f, `const fs=require('fs');const [mode,marker]=process.argv.slice(2);
require('readline').createInterface({input:process.stdin}).on('line',(l)=>{
  if((mode==='hang'||mode==='die')&&!fs.existsSync(marker)){fs.writeFileSync(marker,'1');if(mode==='die')process.exit(0);return;}
  const o=()=>console.log(l==='tabs'?${JSON.stringify(ascii([T(0, 0, '업무 | mailbackup', true), T(0, 1, '세션 보드', true)]))}:'ok');
  mode==='slow'?setTimeout(o,400):o();});`);
  return { command: process.execPath, args: [f, mode, path.join(dir, 'm')] };
};

test('한글 제목 (E19)', async () => {
  const h = createHelper({ ...fakeHelper('ok'), timeout: 2000 });
  const line = await h.ask('tabs');
  h.close();
  assert.ok(/^[\x00-\x7f]*$/.test(line), '답은 ASCII');
  const tabs = JSON.parse(line);
  assert.equal(tabs[0].title, '업무 | mailbackup');
  assert.deepEqual(matchTab({ folder: '업무' }, tabs, 0), { win: 0, idx: 0, pane: 0 });
  assert.deepEqual(matchTab({ folder: 'mailbackup' }, tabs, 0), { win: 0, idx: 0, pane: 1 });
});

// 시험을 빨리 돌리려고 3초 대신 0.3초 (기본값 3000 은 코드에 있다)
for (const mode of ['hang', 'die']) {
  test(`도우미 ${mode === 'hang' ? '멈춤' : '끝남'} (E6)`, async () => {
    const h = createHelper({ ...fakeHelper(mode), timeout: 300, firstTimeout: 300 });
    await assert.rejects(h.ask('tabs'), /도우미 응답 없음/);   // 보드는 이 메시지를 note 로 띄운다
    assert.equal(await h.ask('select 0 1 -1'), 'ok');          // 새 도우미가 떠서 다음 누르기가 된다
    h.close();
  });
}

test('다른 창이면 pane -1 (E9)', () => {
  const tabs = [T(0, 0, 'Desktop | Vault', true), T(1, 0, 'bondswap | fwdcd', false), T(0, 1, 'market_feed', true)];
  assert.equal(selectLine({ win: 1, idx: 0, pane: 1 }, tabs), 'select 1 0 -1');
  assert.equal(selectLine({ win: 0, idx: 0, pane: 1 }, tabs), 'select 0 0 1');
  assert.equal(selectLine({ win: 0, idx: 1, pane: 0 }, tabs), 'select 0 1 -1');   // 칸이 하나인 탭
});

// ---- T5
const rawSession = (d, pid, o) => fs.writeFileSync(path.join(d, 'sessions', pid + '.json'), JSON.stringify(o));

test('pid 재사용: procStart 가 다르면 카드가 없다 (E4)', () => {
  const d = claudeDir();
  putSession(d, 600, { procStart: '111' });
  putSession(d, 601, { procStart: '5' });
  assert.deepEqual(collect({ ...opts(d), procs: { 600: '222', 601: '5' } }).map((r) => r.pid), [601]);
  assert.equal(collect({ ...opts(d), procs: null }).length, 2);   // 도우미가 없으면 검사를 건너뛴다
});

test('한 세션만 형식이 다름', () => {
  const d = claudeDir();
  putSession(d, 700, {});
  rawSession(d, 701, { pid: 701, sessionId: 'sid701', cwd: 'C:\\x\\dir701', kind: 'interactive', version: '9.9' });   // status 없음
  putSession(d, 702, {});
  const off = [{ pid: 701, sessionId: 'sid701', cwd: 'C:\\x\\dir701', kind: 'interactive', status: 'busy', name: 'n', startedAt: 5 }];
  const rows = collect({ ...opts(d), fetchOfficial: () => off });
  assert.equal(rows.length, 3);
  const r = rows.find((x) => x.pid === 701);
  assert.equal(r.group, 'busy');
  assert.equal(r.age, '');
  assert.match(rows.note, /세션 파일 형식이 다르다 \(pid 701, 판 9\.9\)/);
  assert.ok(!/70[02]/.test(rows.note));   // 다른 세션은 정상
});

test('공식 출력 실패: 보드는 돌고 알림은 한 번 (T5)', () => {
  const d = claudeDir();
  putSession(d, 710, {});
  rawSession(d, 711, { pid: 711 });
  const f = () => { throw new Error('x'); };
  let rows = collect({ ...opts(d), fetchOfficial: f });
  assert.deepEqual(rows.map((r) => r.pid), [710]);
  assert.equal((rows.note.match(/공식 출력/g) || []).length, 1);
  assert.match(rows.note, /711/);
  rows = collect({ ...opts(d), now: NOW + 10e3, fetchOfficial: f });
  assert.equal(rows.note.includes('공식 출력'), false);
});

test('공식 출력을 부르는 때: 처음, 5분마다, 형식이 다른 파일을 본 주기', () => {
  const d = claudeDir();
  putSession(d, 720, {});
  let n = 0;
  const run = (dt) => collect({ ...opts(d), now: NOW + dt, fetchOfficial: () => { n++; return []; } });
  run(0); assert.equal(n, 1);
  run(10e3); assert.equal(n, 1);
  run(299e3); assert.equal(n, 1);
  run(301e3); assert.equal(n, 2);
  rawSession(d, 721, { pid: 721 });
  run(311e3); assert.equal(n, 3);
  run(321e3); assert.equal(n, 4);
});

// ---- 화면에서 찾은 것 셋
test('마크다운 표시를 지운다', () => {
  const r = mkRow({ said: '## 제목\n**굵게** `코드` 보통\n> 인용 줄\n### ' });
  const t = layout([r], 62, 30, '').lines.map(strip).join('\n');
  assert.ok(!/\*\*|`|#|>/.test(t), t);
  assert.match(t, /제목/);
  assert.match(t, /굵게 코드 보통/);
  assert.match(t, /인용 줄/);
});

test('쉬는 중 카드의 기한은 빨강, 나머지는 overlay1', () => {
  const t = layout([mkRow({ group: 'rest', due: ['x'], prompts: [{ text: '요청' }], said: '말' })], 62, 8, '').lines.slice(2, 6).join('\n');
  assert.match(t, /38;2;243;139;168;48;2;24;24;37m  기한 1/);
  const { mix } = require('./board.js'), fg = t.match(/38;2;\d+;\d+;\d+/g), frame = [fgOf(mix('dim', 'card', 0.55)), fgOf(mix('dim', 'card', 0.6))];
  assert.equal(fg.filter((m) => m === '38;2;243;139;168').length, 1);
  for (const m of fg.filter((m) => m !== '38;2;243;139;168')) assert.ok(m === '38;2;127;132;156' || frame.includes(m), m);
});

test('--once 는 rows 줄만 내고 줄바꿈으로 끝나지 않는다', () => {
  const s = renderOnce(nine(), 120, 25, '');
  assert.ok(!s.endsWith('\n'));
  assert.equal(s.split('\n').length, 25);
});

// ---- 검토 반영
test('제어 문자는 화면에 닿지 않는다 (2)', () => {
  const r = mkRow({ folder: 'a\x1b[2Jb', prompts: [{ text: 'x\x1b[2Jy' }], said: 'z\x1b[2Jz\x07', tool: 'T\x1b[H' });
  const t = layout([r], 62, 14, 'n\x1b[2J');
  const all = t.lines.join('\n');
  assert.equal(/\x1b(?!\[[0-9;]*m)/.test(all), false);
  assert.match(strip(all), /x \[2Jy/);
  for (const l of t.lines) assert.equal(width(l), 62);
});

test('collect 는 공식 출력을 기다리지 않는다, 캐시는 다음 주기에 (3)', async () => {
  const d = claudeDir();
  putSession(d, 800, {});
  rawSession(d, 801, { pid: 801, sessionId: 'sid801', cwd: 'C:\\x\\dir801', kind: 'interactive' });
  let n = 0, done;
  const fetchOfficial = () => { n++; return new Promise((r) => { done = r; }); };
  const rows = collect({ ...opts(d), fetchOfficial });   // 동기로 돌아온다
  assert.deepEqual(rows.map((r) => r.pid), [800]);
  collect({ ...opts(d), now: NOW + 1e3, fetchOfficial });
  assert.equal(n, 1);   // 진행 중이면 또 부르지 않는다
  done([{ pid: 801, sessionId: 'sid801', cwd: 'C:\\x\\dir801', kind: 'interactive', status: 'busy' }]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(collect({ ...opts(d), now: NOW + 2e3, fetchOfficial }).map((r) => r.pid).sort(), [800, 801]);
});

test('클릭 누름과 뗌이 한 묶음으로 와도 클릭 (4)', () => {
  assert.deepEqual(parseInput({ paste: false }, '\x1b[<0;10;5M\x1b[<0;10;5m'), { click: { x: 9, y: 4 } });
});

test('누르는 순간 탭 목록을 다시 받아 select 를 보낸다 (5)', async () => {
  const raw = [mkRow({ folder: 'a', pid: 1, startedAt: 1 })];
  const lists = [[T(0, 0, 'a', true)], [T(0, 3, 'a', true)]], sent = [];
  const ask = async (l) => { sent.push(l); return l === 'tabs' ? JSON.stringify(lists.shift()) : 'ok'; };
  await focus(ask, raw, raw[0]);   // 그리기 때의 목록은 idx 0 이었다
  const f = await focus(ask, raw, raw[0]);   // 그 사이 탭이 옮겨졌다
  assert.deepEqual(sent, ['tabs', 'select 0 0 -1', 'tabs', 'select 0 3 -1']);
  assert.match(f.msg, /탭으로 감/);
});

test('도우미: 첫 요청은 길게(여기서는 1.5초), 그 뒤는 짧게(0.2초) (6)', async () => {
  const h = createHelper({ ...fakeHelper('slow'), timeout: 200, firstTimeout: 1500 });
  assert.ok(await h.ask('tabs'));   // 0.4초 걸려도 첫 요청은 산다
  await assert.rejects(h.ask('tabs'), /도우미 응답 없음/);
  h.close();
});

test('붙여넣기 끝 표시가 안 오면 2초 뒤 풀리고 Ctrl+C 는 늘 끝낸다 (8)', () => {
  const s = { paste: false };
  assert.equal(parseInput(s, '\x1b[200~', 0), null);
  assert.equal(parseInput(s, 'q', 1000), null);
  assert.deepEqual(parseInput(s, '\x03', 1000), { quit: true });
  assert.deepEqual(parseInput(s, 'q', 2500), { quit: true });
});

test('탭을 못 읽은 경우와 도우미가 없는 경우의 알림, 눌러서 한 알림은 5초 (9)', async () => {
  assert.equal((await readTabs(async () => { throw new Error('x'); })).note, '도우미 응답 없음');
  assert.equal((await readTabs(async () => 'error 창 없음')).note, '탭을 읽을 수 없다');
  assert.equal((await readTabs(async () => '{"a":1}')).note, '탭을 읽을 수 없다');
  assert.deepEqual((await readTabs(async () => '[]')).tabs, []);
  assert.equal(liveNote({ text: '탭으로 감', at: 0 }, 4000), '탭으로 감');
  assert.equal(liveNote({ text: '탭으로 감', at: 0 }, 6000), '');
});

test('그려지지 않은 카드의 숫자 키는 듣지 않는다 (10)', () => {
  const t = layout(Array.from({ length: 20 }, (_, i) => mkRow({ folder: 'p' + i })), 120, 20, '');
  const drawn = t.cards.filter(Boolean).length;
  assert.ok(t.hidden > 0 && drawn < 9);
  assert.equal(pick(t.cards, { key: drawn }), drawn - 1);
  assert.equal(pick(t.cards, { key: drawn + 1 }), -1);
});

test('그리기에서 던져도 알림이 되고 죽지 않는다, lastOnly 거절도 삼킨다 (1)', async () => {
  const seen = [];
  await guard(async () => { throw new Error('터짐'); }, (e) => seen.push('그리기 오류: ' + e.message))();
  assert.deepEqual(seen, ['그리기 오류: 터짐']);
  const errs = [], ran = [];
  const go = lastOnly(async (x) => { ran.push(x); throw new Error('e' + x); }, (e) => errs.push(e.message));
  await go(1); await go(2);
  assert.deepEqual(ran, [1, 2]);
  assert.deepEqual(errs, ['e1', 'e2']);
});

// ---- 테마
test('테마: tokyo 색, 모르는 이름은 mocha, 토큰 13개', (t) => {
  t.after(() => setTheme('mocha'));
  assert.equal(setTheme('tokyo'), 'tokyo');
  const L = layout([{ pid: 1, folder: 'a', status: 'waiting', group: 'waiting', prompts: [], tab: null }], 100, 20).lines;
  assert.match(L[2], /48;2;247;118;142/);
  assert.match(L[2], /48;2;26;27;38/);
  assert.equal(setTheme('nope'), 'mocha');
  for (const [n, th] of Object.entries(THEMES)) {
    assert.equal(Object.keys(th).sort().join(), 'base,blue,card,ctx,dim,green,hot,limit,load,model,onFill,red,strip,sub,text,yellow', n);
    assert.ok(Object.values(th).every((v) => /^[0-9a-f]{6}$/i.test(v)), n);
  }
});

test('폴더 색 테두리: 프로필 탭 색, 쉬는 카드는 흐리게, 없는 폴더와 없는 파일은 dim (E23)', (t) => {
  const { loadColors, mix } = require('./board.js');
  t.after(() => loadColors(path.join(os.tmpdir(), 'no-such-fragment.json')));
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'board-col-')), 'cc.json');
  fs.writeFileSync(f, JSON.stringify({ profiles: [{ name: 'cc' }, { startingDirectory: 'C:\\x\\task\\Repo_Fund', tabColor: '#F38BA8' }, { startingDirectory: 'C:\\x\\bad', tabColor: 'red' }] }));
  assert.deepEqual(loadColors(f), { repo_fund: 'F38BA8' });
  const rows = [mkRow({ folder: 'repo_fund', group: 'busy' }), mkRow({ folder: 'other', group: 'rest' }), mkRow({ folder: 'repo_fund', group: 'rest' })];
  const { lines, cards } = layout(rows, 124, 16, '');
  const at = (i) => lines.slice(cards[i].y0, cards[i].y1 + 1);
  const lead = (fg) => `\x1b[0;${fg};48;2;24;24;37m`;
  for (const l of at(0)) assert.ok(l.startsWith(lead('38;2;243;139;168')), JSON.stringify(l.slice(0, 40)));   // 왼쪽 테두리만 폴더 색
  assert.ok(at(0).every((l) => !l.includes(lead('38;2;243;139;168') + ' │') && !l.includes(lead('38;2;243;139;168') + '─╮')));   // 오른쪽은 회색 (빨강 탭 색이 입력 대기로 안 보이게)
  assert.ok(lines[cards[2].y0].includes(lead(fgOf(mix('F38BA8', 'card', 0.55))) + '╭─'));   // 쉬는 카드는 흐린 폴더 색
  assert.ok(lines[cards[1].y0].startsWith(lead(fgOf(mix('dim', 'card', 0.55))) + '╭─'));   // 색이 없는 폴더
  for (const l of lines) assert.equal(width(l), 124);
  assert.deepEqual(loadColors(path.join(os.tmpdir(), 'no-such-fragment.json')), {});
  assert.ok(!layout(rows, 124, 16, '').lines.join('').includes('38;2;243;139;168'));
});

test('모델 이름: 마지막 Claude 답의 model 을 머리띠에, 좁으면 모델부터 뺀다', () => {
  const { shortModel } = require('./board.js');
  assert.equal(shortModel('claude-fable-5-2'), 'fable 5.2');
  assert.equal(shortModel('claude-sonnet-4-5-20250929'), 'sonnet 4.5');
  assert.equal(shortModel('claude-opus-4'), 'opus 4');
  assert.equal(shortModel('claude-3-5-sonnet-20241022'), '3-5-sonnet');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'board-model-')), 's.jsonl');
  const a = (model, text) => JSON.stringify({ type: 'assistant', timestamp: '2026-11-23T00:00:00Z', message: { role: 'assistant', model, content: [{ type: 'text', text }] } });
  fs.writeFileSync(f, [a('claude-opus-5-5', '하나'), a('claude-fable-5-2', '둘'), a('<synthetic>', '셋')].join('\n') + '\n');
  assert.equal(readTail(f).model, 'claude-fable-5-2');
  fs.appendFileSync(f, a('claude-haiku-5-5', '넷') + '\n');
  assert.equal(readTail(f).model, 'claude-haiku-5-5');   // 늘어난 부분만 읽어도 따라간다
  const band = (W, o) => strip(layout([mkRow({ folder: 'repo_fund', model: 'claude-fable-5-2', ...o })], W, 8, '').lines[2]);
  assert.match(band(62), /^╭─ 1 repo_fund fable 5\.2 ─+[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] 일하는 중 1분 ─╮$/);   // 일하는 카드는 스피너
  assert.doesNotMatch(band(62, { folder: 'x'.repeat(40) }), /fable/);
  assert.match(band(62, { folder: 'x'.repeat(40) }), /일하는 중 1분 ─╮$/);
  assert.equal(width(band(62)), 62);
  assert.match(layout([mkRow({ folder: 'repo_fund', model: 'claude-fable-5-2' })], 62, 8, '').lines[2], /38;2;203;166;247;48;2;\d+;\d+;\d+mfable 5\.2/);   // 일하는 카드 모델은 모브
});

// ---- 사용량과 날짜 (2026-11-30)
test('맨 윗줄: 날짜·시계, PC 사용량, 자리가 모자라면 사용량부터 뺀다', () => {
  const { width: w } = require('./board.js');
  const sys = { cpu: 12, hist: [0, 50, 100, 12], used: 17.3 * 2 ** 30, total: 31.4 * 2 ** 30 };
  const head = (W, s) => strip(layout([mkRow({})], W, 8, '', s).lines[0]);
  const raw = (W, s) => layout([mkRow({})], W, 8, '', s).lines[0];
  // 그림 판: 틱 12칸(앞 빈칸 8 + ▁▆█▃, 제곱근 눈금), RAM 칸 10개(끝 칸은 ⅛ 칸 글자), 숫자
  assert.match(head(190, sys), /CPU {9}▁▆█▃  12% {3}RAM {6}▌ {6}55% 17\.3\/31\.4GB +\d{2}-\d{2}\([일월화수목금토]\) \d{2}:\d{2}:\d{2} $/);
  assert.match(raw(190, sys), /48;2;180;190;254m {5}\x1b\[0;38;2;180;190;254;48;2;49;50;68m▌\x1b\[0;48;2;49;50;68m {4}/);   // 55% = 라벤더 5칸 반 + 빈 4칸
  assert.match(head(190, { ...sys, cpu: null }), /쉬는 중 0 +RAM {6}▌ {6}55%/);   // 첫 그리기는 CPU 없이
  assert.match(head(120, sys), /쉬는 중 0 +CPU 12% {3}RAM {6}▌ {6}55% 17\.3\/31\.4GB {3}\d{2}-/);   // 좁으면 틱 차트부터 숫자로
  assert.match(head(105, sys), /쉬는 중 0 +CPU 12%  RAM 55% 17\.3\/31\.4GB {3}\d{2}-/);       // 더 좁으면 숫자 판
  assert.match(head(190), /쉬는 중 0 +\d{2}-\d{2}\(.\) /);                 // sys 가 없으면 시계만
  assert.doesNotMatch(head(95, sys), /RAM/);
  assert.match(head(95, sys), /\d{2}:\d{2}:\d{2} $/);
  for (const W of [62, 95, 105, 120, 190]) assert.equal(w(head(W, sys)), W);
  // 높으면 피치색 (상태 빨강·노랑이 아닌 색)
  assert.match(raw(190, { ...sys, cpu: 91, used: 30 * 2 ** 30 }), /38;2;250;179;135/);
  assert.doesNotMatch(raw(190, sys), /38;2;250;179;135|48;2;250;179;135/);
});

test('맨 윗줄 한도: 상태줄이 남긴 5시간·주간, 리셋이 지나면 안 그리고 좁으면 뺀다', () => {
  const { limitOf, readLimits, width: w } = require('./board.js');
  const at = new Date(2026, 11, 4, 10, 0), now = new Date(2026, 10, 30, 12).getTime();
  assert.deepEqual(limitOf({ used_percentage: 62.4, resets_at: at.getTime() / 1000 }, now), { pct: 62, resets: at.getTime(), el: null });
  assert.deepEqual(limitOf({ used_percentage: 5, resets_at: at.toISOString() }, now), { pct: 5, resets: at.getTime(), el: null });   // ISO 글 판
  // 속도: 창 길이를 주면 지난 시간 비율. 리셋 4.5일 전이면 7일 창의 2.5/7
  assert.ok(Math.abs(limitOf({ used_percentage: 5, resets_at: at.getTime() / 1000 }, at.getTime() - 4.5 * 864e5, 7 * 864e5).el - 2.5 / 7) < 1e-9);
  assert.equal(readLimits({ seven_day: { used_percentage: 5, resets_at: at.getTime() / 1000 } }, at.getTime() - 9 * 864e5).week.el, 0);   // 7일보다 멀면 0
  assert.equal(limitOf({ used_percentage: 5, resets_at: at.getTime() / 1000 }, at.getTime() + 1), null);   // 리셋 지남
  for (const x of [null, undefined, {}, { resets_at: 9e9 }]) assert.equal(limitOf(x, now), null);
  assert.deepEqual(readLimits(null), { five: null, week: null });   // 파일이 없거나 깨짐
  assert.deepEqual(readLimits({ seven_day: { used_percentage: 1, resets_at: 9e9 } }).five, null);
  const five = { pct: 12, resets: new Date(2026, 10, 30, 22, 0).getTime() }, week = { pct: 62, resets: at.getTime() };
  const sys = { cpu: 12, hist: [12], used: 17.3 * 2 ** 30, total: 31.4 * 2 ** 30, five, week };
  const head = (W, s = sys) => strip(layout([mkRow({})], W, 8, '', s).lines[0]);
  const raw = (W, s = sys) => layout([mkRow({})], W, 8, '', s).lines[0];
  // 한도 막대는 상태줄처럼 5칸, 끝 칸은 ⅛ 칸 글자: 12% = 0.6칸(▋), 62% = 3.1칸(3칸 + ▏)
  // 입력 대기 0 을 안 그려서 190칸에 다 들어간다
  assert.match(head(190), /CPU {12}▃  12% {3}RAM {6}▌ {6}55% 17\.3\/31\.4GB {3}5시간 ▋ {6}12% ~22:00 {3}주간 {4}▏ {3}62% ~12-04\(금\) 10:00 {3}\d{2}-\d{2}\(/);
  assert.match(raw(190), /38;2;245;194;231;48;2;49;50;68m▋\x1b\[0;48;2;49;50;68m {4}/);   // 한도는 statusline 과 같은 분홍
  assert.match(raw(190), /38;2;245;194;231;48;2;\d+;\d+;\d+m  12%/);
  assert.match(head(180), /CPU 12% {3}RAM {6}▌ {6}55% .*5시간 ▋ {6}12% ~22:00 {3}주간 {4}▏ {3}62%/);   // 틱 차트부터 뺀다
  assert.match(head(160), /CPU 12%  RAM 55% 17\.3\/31\.4GB {3}5시간 12% ~22:00 {3}주간 62% ~12-04\(금\) 10:00 {3}\d{2}-/);
  assert.match(head(140), /RAM 55% 17\.3\/31\.4GB {3}주간 62% ~12-04/);   // 그다음 5시간
  assert.doesNotMatch(head(140), /5시간/);
  assert.match(head(120), /RAM 55% 17\.3\/31\.4GB {3}\d{2}-/);
  assert.doesNotMatch(head(120), /주간/);
  for (const W of [100, 120, 140, 160, 180, 190]) assert.equal(w(head(W)), W);
  assert.match(raw(200, { ...sys, week: { ...week, pct: 85 } }), /48;2;250;179;135m {4}/);   // 80%부터 피치, 85% = 4칸
  assert.match(head(200, { ...sys, five: null, week: null }), /CPU {12}▃  12% {3}RAM {6}▌ {6}55% 17\.3\/31\.4GB {3}\d{2}-/);   // 파일이 없으면 전과 같다
  // 속도 눈금: 64% 쓰고 82% 지남 = 분홍 3칸과 ▎, 다섯째 칸 왼쪽 끝에 눈금. 앞서지 않았으니 분홍 그대로
  const pace = (pct, el) => raw(190, { ...sys, week: { ...week, pct, el } }).split('주간')[1];
  assert.match(strip(pace(64, 0.82)), /^ {4}▎▏  64%/);
  assert.match(pace(64, 0.82), /48;2;245;194;231m {3}\x1b\[0;38;2;245;194;231;48;2;49;50;68m▎\x1b\[0;38;2;205;214;244;48;2;49;50;68m▏/);
  assert.match(strip(pace(64, 0.9)), /^ {4}▎▕/);                       // 칸 오른쪽 반이면 오른쪽 끝
  assert.match(pace(64, 0.3), /48;2;250;179;135m/);                     // 지난 시간보다 15 넘게 앞서면 피치
  assert.doesNotMatch(pace(35, 0.3), /250;179;135/);                    // 5 안쪽이면 분홍 그대로 (주 초반에 깜빡이지 않게)
  assert.doesNotMatch(pace(35, 0.3), new RegExp(fgOf(require('./board.js').mix('limit', 'hot', 0.5))));
  assert.match(pace(40, 0.3), new RegExp(fgOf(require('./board.js').mix('limit', 'hot', 0.5)) + ';48;2;\\d+;\\d+;\\d+m  40%'));   // 5~15 앞서면 분홍과 피치 사이
  assert.match(pace(64, 0.3), /38;2;30;30;46;48;2;250;179;135m▕/);      // 채운 칸 위 눈금은 바탕색 글
  // 5시간 창도 속도 눈금: 리셋 3시간 전이면 2/5 지남
  const r5 = readLimits({ five_hour: { used_percentage: 50, resets_at: (now + 3 * 3600e3) / 1000 } }, now).five;
  assert.ok(Math.abs(r5.el - 0.4) < 1e-9);
  assert.equal(w(strip(raw(190, { ...sys, week: { ...week, el: 0.82 } }))), 190);
});

test('카드 바닥줄: 세션 메모리와 CPU, 좁으면 뺀다', () => {
  const foot = (W, o) => strip(layout([mkRow({ due: ['x'], ...o })], W, 8, '').lines[5]);
  assert.match(foot(62, { usage: { mem: 734 * 2 ** 20, cpu: 3 } }), /^╰─ devlog 없음  할 일 0  기한 1 ─+ CPU 3%  734MB ─╯$/);
  assert.match(foot(62, { usage: { mem: 1.5 * 2 ** 30, cpu: null } }), /기한 1 ─+ 1\.5GB ─╯$/);
  assert.match(foot(62, { usage: { mem: 700 * 2 ** 20, cpu: 0 } }), /기한 1 ─+ 700MB ─╯$/);   // 0%는 안 적는다
  const hot = (o) => layout([mkRow({ ...o })], 62, 8, '').lines[5];
  assert.match(hot({ usage: { mem: 1.5 * 2 ** 30, cpu: 0 } }), /38;2;250;179;135;48;2;\d+;\d+;\d+m1\.5GB/);   // 1GB부터 피치
  // 쉬는 카드는 메모리도 흐리고 '재시작' 표시만 피치
  const restHot = hot({ group: 'rest', usage: { mem: 1.5 * 2 ** 30, cpu: 0 } });
  assert.doesNotMatch(restHot, /250;179;135;48;2;\d+;\d+;\d+m1\.5GB/);
  assert.match(restHot, /m1\.5GB/);
  assert.match(restHot, /38;2;250;179;135;48;2;\d+;\d+;\d+m 재시작/);
  assert.doesNotMatch(hot({ usage: { mem: 1.5 * 2 ** 30, cpu: 0 } }), /재시작/);   // 일하는 카드에는 안 붙는다
  assert.doesNotMatch(hot({ group: 'rest', usage: { mem: 900 * 2 ** 20, cpu: 0 } }), /재시작/);
  assert.doesNotMatch(foot(62, {}), /MB|GB/);
  assert.doesNotMatch(foot(40, { usage: { mem: 734 * 2 ** 20, cpu: 3 }, partial: true }), /MB/);
  assert.equal(width(foot(62, { usage: { mem: 734 * 2 ** 20, cpu: 3 } })), 62);
});

test('CPU 계산: PC 전체와 세션', () => {
  const { cpuPct, cpuTimes, procUse, fmtMem } = require('./board.js');
  const c = (user, idle) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });
  const a = cpuTimes([c(100, 900), c(100, 900)]), b = cpuTimes([c(150, 950), c(130, 970)]);
  assert.equal(cpuPct(a, b), 40);        // 바쁜 80 / 전체 200
  assert.equal(cpuPct(null, b), null);
  assert.equal(cpuPct(b, b), null);
  assert.deepEqual(procUse({ 7: [1, 1000] }, { 7: [5, 3000] }, 7, 10000, 4), { mem: 5, cpu: 5 });   // 2초 / (10초 × 4코어)
  assert.deepEqual(procUse(null, { 7: [5, 3000] }, 7, 10000, 4), { mem: 5, cpu: null });
  assert.deepEqual(procUse({ 7: [1, 9000] }, { 7: [5, 3000] }, 7, 10000, 4), { mem: 5, cpu: null });   // pid 가 다시 쓰여 줄었을 때
  assert.equal(procUse({}, {}, 7, 10000, 4), null);
  assert.equal(fmtMem(734 * 2 ** 20), '734MB');
  assert.equal(fmtMem(1.5 * 2 ** 30), '1.5GB');
});

// ---- 컨텍스트와 재시작 (2026-11-30)
test('컨텍스트: 마지막 Claude 답 usage 합, 압축 창은 settings 에서', () => {
  const { ctxWindow, fmtTok } = require('./board.js');
  const f = path.join(tmp(), 's.jsonl');
  const a = (model, usage) => JSON.stringify({ type: 'assistant', timestamp: TS, message: { role: 'assistant', model, usage, content: [{ type: 'text', text: '말' }] } });
  fs.writeFileSync(f, [a('claude-opus-5-5', { input_tokens: 2, cache_creation_input_tokens: 1871, cache_read_input_tokens: 113517, output_tokens: 111 }),
    a('<synthetic>', { input_tokens: 0 }), a('claude-opus-5-5', undefined)].join('\n') + '\n');
  assert.equal(readTail(f).ctx, 115390);   // usage 없는 답과 synthetic 은 건너뛴다 (E24)
  fs.appendFileSync(f, a('claude-opus-5-5', { input_tokens: 5, cache_read_input_tokens: 20000 }) + '\n');
  assert.equal(readTail(f).ctx, 20005);    // 압축 뒤 새 답이 오면 따라간다
  const s = { autoCompactWindow: 300000, modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 600000 }, 'claude-fable-5-2': { effortLevel: 'high' } } };
  assert.equal(ctxWindow('claude-opus-5-5', s), 600000);
  assert.equal(ctxWindow('claude-fable-5-2', s), 300000);
  assert.equal(ctxWindow('claude-fable-5-2', { modelSettings: {} }), null);
  assert.equal(ctxWindow(null, null), null);
  assert.equal(fmtTok(115390), '115k');
  assert.equal(fmtTok(1.2e6), '1.2M');
});

test('카드 바닥줄: 컨텍스트 막대, 80%부터 피치, 좁으면 CPU·막대·컨텍스트 순으로 뺀다', () => {
  const foot = (W, o) => strip(layout([mkRow({ due: ['x'], ...o })], W, 8, '').lines[5]);
  const raw = (W, o) => layout([mkRow({ due: ['x'], ...o })], W, 8, '').lines[5];
  const u = { mem: 734 * 2 ** 20, cpu: 3 };
  assert.match(foot(62, { ctx: 115000, ctxMax: 600000, usage: { ...u, cpu: 0 } }), /기한 1 ─+ ctx {7}115k  734MB ─╯$/);
  assert.match(raw(62, { ctx: 115000, ctxMax: 600000, usage: u }), /48;2;137;220;235m \x1b\[0;48;2;49;50;68m {4}/);   // 19% = 1칸 + 빈 4칸, statusline 과 같은 하늘색
  assert.match(raw(62, { ctx: 115000, usage: u }), /38;2;137;220;235;48;2;\d+;\d+;\d+m115k/);
  assert.match(foot(80, { ctx: 115000, ctxMax: 600000, usage: u }), /ctx {7}115k  CPU 3%  734MB ─╯$/);
  assert.match(foot(62, { ctx: 115000, usage: u }), /기한 1 ─+ ctx 115k  CPU 3%  734MB ─╯$/);   // 창 크기를 모르면 숫자만
  assert.match(raw(62, { ctx: 500000, ctxMax: 600000 }), /38;2;250;179;135;48;2;\d+;\d+;\d+m 500k/);   // 83%
  assert.doesNotMatch(raw(62, { ctx: 400000, ctxMax: 600000 }), /250;179;135/);
  assert.doesNotMatch(raw(62, { group: 'rest', ctx: 500000, ctxMax: 600000 }), /250;179;135/);   // 쉬는 카드는 흐림
  // 막대 색은 자리에 따라 하늘에서 피치, 빨강으로: 590k 면 끝 칸이 빨강 쪽
  assert.match(raw(62, { ctx: 590000, ctxMax: 600000 }), /48;2;137;220;235m {2}/);
  assert.match(raw(62, { ctx: 590000, ctxMax: 600000 }), new RegExp(fgOf(require('./board.js').ramp([[0, 'ctx'], [0.5, 'ctx'], [0.8, 'hot'], [1, 'red']], 0.9))));
  const w = (W) => foot(W, { ctx: 115000, ctxMax: 600000, usage: u });
  assert.match(w(66), /기한 1 ─+ ctx {7}115k  CPU 3%  734MB ─╯$/);
  assert.match(w(58), /기한 1 ─+ ctx {7}115k  734MB ─╯$/);   // CPU 먼저 뺀다
  assert.match(w(52), /기한 1 ─+ ctx 115k  734MB ─╯$/);     // 다음은 막대
  assert.match(w(50), /기한 1 ─+ 734MB ─╯$/);
  for (const W of [44, 50, 52, 58, 62, 66, 80]) assert.equal(width(w(W)), W);
  assert.equal(width(foot(20, { ctx: 115000, ctxMax: 600000, usage: u, partial: true })), 20);   // 왼쪽만으로 넘쳐도 안 죽는다
});

test('키·토큰은 가린다: 친 글, Claude 말, 지금 도구', () => {
  const key = 'sk-ant-' + 'usr-' + 'A1b2C3d4E5f6G7h8';
  const scr = strip(layout([mkRow({ folder: 'Vault', prompts: [{ text: '이 키 써 ' + key }], said: 'ghp_' + 'abcdefghij1234567890 넣음', tool: 'Bash export X=' + key, group: 'busy' })], 120, 10, '').lines.join('\n'));
  assert.doesNotMatch(scr, /A1b2C3d4/);
  assert.doesNotMatch(scr, /abcdefghij1234/);
  assert.match(scr, /sk-ant-…\(가림\)/);
  assert.match(scr, /ghp_…\(가림\)/);
  assert.match(strip(layout([mkRow({ folder: 'a', prompts: [{ text: 'task-runner sk-1 ok' }] })], 120, 8, '').lines.join('')), /task-runner sk-1 ok/);   // 짧은 것은 그대로
});

// ---- 보기 전용 다듬기 (2026-12-02): 쉬는 카드 선반, 고양이, 스피너
test('선반: 쉬는 카드는 바닥에 두 줄로 접고 번호와 누르기는 탭 순서 그대로', () => {
  const rows = [mkRow({ pid: 1, folder: 'a', group: 'mine' }), mkRow({ pid: 2, folder: 'b', group: 'rest' }),
    mkRow({ pid: 3, folder: 'c', group: 'busy' }), mkRow({ pid: 4, folder: 'd', group: 'rest' })];
  const t = layout(rows, 190, 36, '');
  const scr = t.lines.map(strip);
  assert.equal(t.lines.length, 36);
  for (const l of t.lines) assert.equal(width(l), 190);
  // 큰 카드는 a, c (위), 쉬는 b, d 는 선반에 2줄
  assert.equal(t.cards[0].y1 - t.cards[0].y0 + 1, t.cards[2].y1 - t.cards[2].y0 + 1);
  assert.ok(t.cards[0].y1 - t.cards[0].y0 + 1 >= 4);
  assert.equal(t.cards[1].y1 - t.cards[1].y0 + 1, 2);
  assert.ok(t.cards[1].y0 > t.cards[2].y1);
  assert.match(scr[t.cards[1].y0 - 1], /^ 쉬는 중 2/);
  assert.match(scr[t.cards[1].y0], /^╭─ 2 b ─+ zZ 1분 ─╮/);                   // 선반 카드: 번호 그대로, 상태 글은 zZ
  assert.match(scr[t.cards[3].y0], /4 d ─+ zZ 1분 ─╮/);
  assert.match(scr[t.cards[1].y1], /^╰─ devlog 없음  할 일 0 ─+╯/);
  assert.ok(t.cards[3].x1 < 190 - 20);                                         // 선반 오른쪽 20칸은 곰 자리
  assert.ok([27, 28, 29, 30, 31, 32, 33, 34].every((y) => /[▀▄]/.test(scr[y].slice(-20))));   // 선반(31~34)보다 키가 커서 위 빈 줄까지
  assert.ok(!/[▀▄]/.test(scr[26]));
  assert.equal(t.cards[3].y1, 33);                                             // 선반은 바닥에 붙는다 (아랫줄과 사이 한 줄)
  assert.equal(pick(t.cards, { key: 2 }), 1);                                  // 숫자 키 2 는 선반의 b
  assert.equal(pick(t.cards, { click: { x: t.cards[3].x0 + 3, y: t.cards[3].y0 + 1 } }), 3);
  // 다 쉬면 위에는 안내 한 줄, 아래 선반
  const all = layout(rows.map((r) => ({ ...r, group: 'rest' })), 190, 36, '').lines.map(strip);
  assert.match(all[2], /지금 볼 세션이 없다/);
  // 창이 낮아 큰 카드가 4줄이 안 되면 선반 없이 옛 격자
  const low = layout(Array.from({ length: 9 }, (_, i) => mkRow({ pid: i, folder: 'p' + i, group: i % 2 ? 'rest' : 'busy' })), 120, 20, '');
  assert.ok(low.lines.map(strip).every((l) => !/^ 쉬는 중 \d/.test(l)));
});

test('곰: 자리가 있으면 픽셀 북극곰, 없으면 아랫줄 오른쪽 끝에 글자 얼굴', () => {
  const { petMood, petLines } = require('./board.js');
  const rowsOf = (gs) => gs.map((g, i) => mkRow({ pid: i, folder: 'p' + i, group: g }));
  // 빈 줄이 넉넉하면 아랫줄 위 여덟 줄 오른쪽 끝에 픽셀 곰, 아랫줄 얼굴은 없다
  const p = layout(rowsOf(['waiting', 'mine']), 190, 36, '', undefined, 1000).lines;
  assert.match(strip(p[35]), / q 끝 +$/);
  assert.ok([27, 28, 29, 30, 31, 32, 33, 34].every((y) => /[▀▄]/.test(strip(p[y]).slice(-20))));
  assert.ok(!/[▀▄]/.test(strip(p[26])));
  for (const l of p) assert.equal(width(l), 190);
  assert.match(p[27], /38;2;63;38;49/);                                        // 그림 제 색(테두리 3f2631)
  // 자리가 없으면 글자 얼굴 (세션 9개가 화면을 채움)
  const nine9 = (g) => [g, ...Array(8).fill('busy')];
  const foot = (gs, note = '') => strip(layout(rowsOf(gs), 190, 37, note).lines[36]);
  assert.match(foot(nine9('waiting')), /\(o\.o\)! $/);
  assert.match(foot(nine9('mine')), /\(\^\.\^\)\/ $/);
  assert.match(foot(nine9('busy')), /\(\^\.\^\) $/);
  assert.match(foot([]), / q 끝 +$/);                                          // 세션이 없으면 곰도 없다
  const long = foot(nine9('busy'), '알림 '.repeat(80));
  assert.equal(width(long), 190);
  assert.match(long, /^ 숫자 키나 클릭으로 그 세션 탭  q 끝  알림/);
  assert.match(long, /\(\^\.\^\) $/);                                          // 알림이 길면 알림을 자르고 얼굴은 남는다
  assert.match(layout(rowsOf(nine9('busy')), 190, 37, '').lines[36], /38;2;245;194;231;48;2;\d+;\d+;\d+;?1?m?\(\^/);   // 분홍
  // 표정: 입력 대기 > 내 차례 > 일하는 중 > 다 쉼. 5초마다 0.3초 깜빡, 일할 때는 1.2초마다 좌우로 돌아봄
  const c = (o) => ({ waiting: 0, mine: 0, busy: 0, rest: 0, ...o });
  assert.deepEqual(petMood(c({ waiting: 1, mine: 1 }), 400), { eyes: 'open', blush: false, flip: false, mark: '!', ink: 'red' });
  assert.equal(petMood(c({ waiting: 1 }), 700).mark, '');                     // ! 는 반초마다 깜빡
  assert.equal(petMood(c({ mine: 1, busy: 1 }), 1000).blush, true);
  assert.equal(petMood(c({ busy: 1 }), 1000).flip, false);
  assert.equal(petMood(c({ busy: 1 }), 1300).flip, true);
  assert.equal(petMood(c({ busy: 1 }), 5100).eyes, 'closed');
  assert.deepEqual(petMood(c({ rest: 2 }), 1000), { eyes: 'closed', blush: false, flip: false, mark: 'zZ', ink: 'dim' });
  // 그림: 8줄 20칸, 표정마다 다른 그림, 돌아보면 좌우가 바뀐다
  const draw = (o, t) => petLines(c(o), t).map((l) => l.map((s) => s.join('|')).join('/'));
  const open = draw({ busy: 1 }, 1000);
  assert.equal(open.length, 8);
  for (const l of petLines(c({ busy: 1 }), 1000)) assert.equal(l.reduce((a, s) => a + width(s[3]), 0), 20);
  assert.notDeepEqual(open, draw({ busy: 1 }, 1300));
  assert.notDeepEqual(open, draw({ busy: 1 }, 5100));
  assert.notDeepEqual(open, draw({ mine: 1 }, 1000));
});

test('스피너: 일하는 카드만, 시각에 따라 다음 칸', () => {
  const { spinFrame } = require('./board.js');
  assert.notEqual(spinFrame(0), spinFrame(200));
  assert.equal(spinFrame(0), spinFrame(2000));                                 // 열 칸이 한 바퀴
  const band = (g) => strip(layout([mkRow({ group: g })], 62, 8, '').lines[2]);
  assert.match(band('busy'), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] 일하는 중/);
  assert.doesNotMatch(band('mine'), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
});

// ---- 꾸미기 둘째 판 (2026-12-02): 입력 대기 종류, 이번 요청 도구 수, 띠 모드가 읽는 요약
test('입력 대기 종류: 답이 안 온 마지막 도구로 질문·허락·계획 확인', () => {
  const { waitKind } = require('./board.js');
  assert.equal(waitKind('AskUserQuestion'), '질문');
  assert.equal(waitKind('ExitPlanMode'), '계획 확인');
  assert.equal(waitKind('Bash'), '허락');
  assert.equal(waitKind(null), null);
  const top = (o) => strip(layout([mkRow({ group: 'waiting', status: 'waiting', ...o })], 62, 8, '').lines[2]);
  assert.match(top({ waitKind: '질문' }), /질문 대기/);
  assert.match(top({ waitKind: '허락', toolName: 'Bash' }), /허락 대기 Bash/);
  assert.match(top({ waitKind: '계획 확인' }), /계획 확인/);
  assert.match(top({}), /입력 대기/);   // 모르면 전처럼
  const d = claudeDir();
  putSession(d, 501, { status: 'waiting', statusUpdatedAt: NOW });
  const u = (content) => JSON.stringify({ type: 'user', timestamp: TS, message: { role: 'user', content } });
  const a = (content) => JSON.stringify({ type: 'assistant', timestamp: TS, message: { role: 'assistant', content } });
  fs.writeFileSync(path.join(d, 'projects', 'slug', 'sid501.jsonl'), [u('물어봐'), a([{ type: 'tool_use', name: 'AskUserQuestion', input: {} }])].join('\n') + '\n');
  const r = collect(opts(d))[0];
  assert.equal(r.waitKind, '질문');
  assert.equal(r.sessionId, 'sid501');
});

test('이번 요청 도구 수: 마지막 친 요청 뒤로, 새 요청이면 다시 센다', () => {
  const f = path.join(tmp(), 's.jsonl');
  const u = (content) => JSON.stringify({ type: 'user', timestamp: TS, message: { role: 'user', content } });
  const a = (content) => JSON.stringify({ type: 'assistant', timestamp: TS, message: { role: 'assistant', content } });
  const tu = (name) => a([{ type: 'tool_use', name, input: {} }]);
  const res = u([{ type: 'tool_result', content: 'ok' }]);
  fs.writeFileSync(f, [u('첫 요청'), tu('Grep'), res, u('둘째'), tu('Read'), res, tu('Read'), res, a([{ type: 'text', text: '보고' }, { type: 'tool_use', name: 'Edit', input: {} }])].join('\n') + '\n');
  const t = readTail(f);
  assert.deepEqual(t.tools, { Read: 2, Edit: 1 });
  assert.equal(t.toolName, 'Edit');
  fs.appendFileSync(f, [res, a([{ type: 'text', text: '끝' }])].join('\n') + '\n');
  assert.equal(readTail(f).toolName, null);   // 말로 끝나면 기다리는 도구 없음
  fs.appendFileSync(f, u('셋째') + '\n');
  assert.deepEqual(readTail(f).tools, {});
  const card = (o) => layout([mkRow({ prompts: [{ text: '요청' }], said: '말', ...o })], 62, 9, '').lines.map(strip).join('\n');
  assert.match(card({ tools: { Read: 2, Edit: 5, Bash: 1 } }), /│ 이번 요청 Edit 5  Read 2  Bash 1 +│/);   // 많이 쓴 순
  assert.doesNotMatch(card({ group: 'rest', tools: { Read: 2 } }), /이번 요청/);
});

test('띠 모드가 읽는 요약: 상태와 폴더만, 옆 파일에 쓰고 바꿔 단다', () => {
  const { writeState } = require('./board.js');
  const dir = tmp(), f = path.join(dir, 'cache', 'board-state.json');
  writeState([mkRow({ pid: 7, sessionId: 's7', folder: 'repo_fund', group: 'waiting', waitKind: '허락', since: 5, prompts: [{ text: '비밀' }], said: '말' }),
    mkRow({ pid: 8, folder: 'Vault', group: 'rest' })], f, 1234);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(j, { at: 1234, rows: [
    { sessionId: 's7', pid: 7, folder: 'repo_fund', group: 'waiting', wait: '허락', since: 5 },
    { sessionId: null, pid: 8, folder: 'Vault', group: 'rest', wait: null, since: null }] });
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['board-state.json']);   // 옆 파일이 남지 않는다
  assert.doesNotThrow(() => writeState([], path.join(dir, 'cache', 'board-state.json', 'x.json')));   // 못 쓰면 조용히 건너뛴다
});

test('막대: ⅛ 칸 끝, 칸마다 자리 색', () => {
  const { meter, ramp } = require('./board.js');
  assert.deepEqual(meter(0.55, 10, () => 'load'), [[null, 'load', false, '     '], ['load', 'strip', false, '▌'], [null, 'strip', false, '    ']]);
  assert.deepEqual(meter(0, 3, () => 'x'), [[null, 'strip', false, '   ']]);
  assert.deepEqual(meter(2, 2, () => 'x'), [[null, 'x', false, '  ']]);          // 넘치면 꽉 찬 막대
  assert.equal(ramp([[0, 'ffffff'], [1, '000000']], 0.5), '808080');
  assert.equal(ramp([[0, 'ffffff'], [1, '000000']], 1), '000000');
});
