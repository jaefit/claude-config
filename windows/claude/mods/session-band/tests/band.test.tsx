import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { fit, width } from '../hooks/register'

const NOW = 1_796_171_268_160
const BAND = { plugin: 'session-band', surface: 'terminal', component: 'AbovePrompt' } as const
const props = (bodyColumns: number) => ({
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 5,
  bodyColumns,
  scroll: { offset: 0, bodyRows: 5 },
  view: {},
})
const row = (sessionId: string, folder: string, group: string, wait: string | null = null) => ({
  sessionId,
  pid: 1,
  folder,
  group,
  wait,
  since: NOW - 5000,
})
const BOARD = {
  at: NOW - 1000,
  rows: [
    row('me', 'Desktop', 'waiting', '질문'),
    row('a', 'ficc_news_alarm', 'waiting', '허락'),
    row('b', 'fwdcd_monitor', 'busy'),
    row('c', 'repo_fund', 'mine'),
    row('d', 'study', 'rest'),
    row('e', 'signals', 'waiting'),
    row('f', 'bondswap_monitor', 'mine'),
    row('g', 'minutes', 'busy'),
  ],
}

// The board file as the test says it stands; `file.text` undefined is a missing file.
const start = async ($: Engine, on: On, file: { text?: string }) => {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('session.id', () => ({ value: 'me' }))
  on('fs.read', (_, e) =>
    e.path === 'C:\\Users\\me\\.claude\\cache\\board-state.json' && file.text !== undefined
      ? { value: file.text }
      : { deny: 'ENOENT' },
  )
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  return clock
}

// The row as drawn: the outer Text's children, separators and colored pieces in order.
const shown = async ($: Engine, bodyColumns: number) => {
  const ui = await $.ui.mount({ ...BAND, props: props(bodyColumns) })
  const [outer, ...pieces] = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  const flat = (c: unknown): string =>
    typeof c === 'string' ? c : ((c as { children?: unknown[] }).children ?? []).map(flat).join('')

  return { line: flat(outer ?? ''), colors: pieces.map(p => p.props.color) }
}

test('a missing board file draws nothing', async ($, on) => {
  await start($, on, {})

  expect((await shown($, 120)).line).toBe('')
})

test('a stale board draws nothing, and a half-written file keeps the last good one', async ($, on) => {
  const file = { text: JSON.stringify({ ...BOARD, at: NOW - 31_000 }) }
  const clock = await start($, on, file)
  expect((await shown($, 120)).line).toBe('')

  file.text = JSON.stringify(BOARD)
  await clock.advance(2000)
  expect((await shown($, 120)).line).toContain('ficc_news_alarm')

  file.text = '{"at": 17961712'
  await clock.advance(2000)
  expect((await shown($, 120)).line).toContain('ficc_news_alarm')

  // the last good one is now 35 s old: the board counts as stopped
  await clock.advance(30_000)
  expect((await shown($, 120)).line).toBe('')
})

test('own session is left out; order and colors at full width', async ($, on) => {
  await start($, on, { text: JSON.stringify(BOARD) })
  const { line, colors } = await shown($, 120)

  expect(line).not.toContain('Desktop')
  expect(line).toBe(
    '● ficc_news_alarm 허락  ● signals 입력 대기  ● repo_fund ● bondswap_monitor 내 차례  일하는 중 2  쉬는 중 1',
  )
  expect(colors).toEqual(['#f38ba8', '#f38ba8', '#f9e2af', '#a6e3a1', '#7f849c'])
})

test('a narrow band drops rest, then busy, then shortens mine names before waiting ones', async ($, on) => {
  await start($, on, { text: JSON.stringify(BOARD) })

  expect((await shown($, 100)).line).toBe(
    '● ficc_news_alarm 허락  ● signals 입력 대기  ● repo_fund ● bondswap_monitor 내 차례  일하는 중 2',
  )
  expect((await shown($, 85)).line).toBe(
    '● ficc_news_alarm 허락  ● signals 입력 대기  ● repo_fund ● bondswap_monitor 내 차례',
  )
  expect((await shown($, 60)).line).toBe('● ficc_new… 허락  ● signals 입력 대기  ● rep… ● bon… 내 차례')
})

test('the row never passes bodyColumns', () => {
  const band = {
    waiting: [
      { folder: 'ficc_news_alarm', wait: '계획 확인' },
      { folder: '전임자님_인수인계', wait: '입력 대기' },
    ],
    mine: ['repo_fund', 'bondswap_monitor', 'study'],
    busy: 3,
    rest: 2,
  }
  for (let cols = 1; cols <= 140; cols++) {
    const parts = fit(band, cols)
    const used = parts.reduce((n, p) => n + width(p.text), 0) + 2 * Math.max(0, parts.length - 1)
    expect(used <= cols).toBe(true)
  }
})
