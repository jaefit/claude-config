// 세션 보드(~/.claude/tools/board.js)가 고쳐 쓰는 ~/.claude/cache/board-state.json 을 2초마다 읽어
// 다른 세션 상태를 프롬프트 위 한 줄로 그린다. 읽기만 한다.
// 보드가 돌지 않으면(파일이 없거나 at 이 30초보다 묵었으면) 아무것도 그리지 않는다.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Band } from '../types'

const band = atom({ plugin: 'session-band', key: 'band' } as const, null, {
  shape: 'band-1',
})

const STALE_MS = 30_000
const GROUPS = ['waiting', 'mine', 'busy', 'rest']
const RED = '#f38ba8'
const YELLOW = '#f9e2af'
const GREEN = '#a6e3a1'
const GREY = '#7f849c'
// 이름을 줄일 때 먼저 이만큼까지 줄이고, 그래도 안 들어가면 더 줄인다
const FLOOR = 4

type Row = { sessionId?: unknown; folder?: unknown; group?: unknown; wait?: unknown }
type Board = { at: number; rows: Row[] }
export type Part = { text: string; color: string; isBold: boolean }

export const parse = (text: string): Board | undefined => {
  try {
    const board = JSON.parse(text)

    return typeof board?.at === 'number' && Array.isArray(board.rows) ? board : undefined
  } catch {
    return undefined
  }
}

export const summarize = (board: Board, me: string, now: number): Band | null => {
  if (now - board.at > STALE_MS) return null
  const rows = board.rows.filter(
    (r): r is { sessionId: unknown; folder: string; group: string; wait: unknown } =>
      typeof r?.folder === 'string' && GROUPS.includes(r.group as string) && r.sessionId !== me,
  )
  const of = (group: string) => rows.filter(r => r.group === group)
  if (rows.length === 0) return null

  return {
    waiting: of('waiting').map(r => ({
      folder: r.folder,
      wait: typeof r.wait === 'string' && r.wait !== '' ? r.wait : '입력 대기',
    })),
    mine: of('mine').map(r => r.folder),
    busy: of('busy').length,
    rest: of('rest').length,
  }
}

// 터미널 칸 너비: 한글·한자·전각은 2칸, 나머지(●, … 포함)는 1칸
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3fffd}]/u
export const width = (text: string) => [...text].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0)

const clip = (text: string, max: number) => {
  if (width(text) <= max) return text
  let out = ''
  for (const c of text) {
    if (width(out + c) + 1 > max) break
    out += c
  }

  return `${out}…`
}

const total = (parts: Part[]) =>
  parts.reduce((n, p) => n + width(p.text), 0) + 2 * Math.max(0, parts.length - 1)

// 마지막 수단: 칸 수에서 잘라 낸다
const cut = (parts: Part[], cols: number): Part[] => {
  const out: Part[] = []
  for (const p of parts) {
    const room = cols - total(out) - (out.length > 0 ? 2 : 0)
    if (room < 1) break
    out.push({ ...p, text: clip(p.text, room) })
  }

  return out
}

// 순서: 대기 → 내 차례 → 일하는 중 → 쉬는 중. 안 들어가면 쉬는 중, 일하는 중을 빼고,
// 내 차례 이름부터 줄인 뒤 대기 이름을 줄인다(대기 이름이 가장 길게 남는다).
export const fit = (b: Band, cols: number): Part[] => {
  const build = (capWaiting: number, capMine: number, hasBusy: boolean, hasRest: boolean): Part[] => [
    ...b.waiting.map(w => ({
      text: `● ${clip(w.folder, capWaiting)} ${w.wait}`,
      color: RED,
      isBold: true,
    })),
    ...(b.mine.length > 0
      ? [{ text: `${b.mine.map(m => `● ${clip(m, capMine)}`).join(' ')} 내 차례`, color: YELLOW, isBold: false }]
      : []),
    ...(hasBusy && b.busy > 0 ? [{ text: `일하는 중 ${b.busy}`, color: GREEN, isBold: false }] : []),
    ...(hasRest && b.rest > 0 ? [{ text: `쉬는 중 ${b.rest}`, color: GREY, isBold: false }] : []),
  ]
  const longest = Math.max(1, ...b.waiting.map(w => width(w.folder)), ...b.mine.map(width))
  const floor = Math.min(FLOOR, longest)
  const caps: [number, number][] = []
  for (let m = longest; m >= floor; m--) caps.push([longest, m])
  for (let w = longest - 1; w >= floor; w--) caps.push([w, floor])
  for (let m = floor - 1; m >= 1; m--) caps.push([floor, m])
  for (let w = floor - 1; w >= 1; w--) caps.push([w, 1])
  const tries = [
    build(longest, longest, true, true),
    build(longest, longest, true, false),
    ...caps.map(([w, m]) => build(w, m, false, false)),
  ]
  const fitting = tries.find(parts => total(parts) <= cols)

  return fitting ?? cut(tries[tries.length - 1] ?? [], cols)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
    const path = `${home}/.claude/cache/board-state.json`
    let last: Board | undefined
    let shown: string | undefined
    let isReading = false

    const tick = async () => {
      if (isReading) return
      isReading = true
      try {
        // 없는 파일, 쓰다 만 JSON, 틀린 모양이면 마지막으로 읽은 값을 쓴다
        last = parse(await $.fs.read(path).catch(() => '')) ?? last
        const value = last ? summarize(last, await $.session.id(), await $.clock.now()) : null
        const key = JSON.stringify(value)
        if (key !== shown) {
          await update($, band, () => value)
          shown = key
        }
      } catch {
        // 다음 틱에 다시 해 본다
      } finally {
        isReading = false
      }
    }

    void tick()
    $.clock.every(2000, tick)

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const value = await read($, band)
    const parts = value && !e.props.hasSurvey ? fit(value, e.props.bodyColumns) : []
    if (parts.length === 0) return next(e)
    const { Text } = $.ui.resolve(e)

    return (
      <Text wrap="truncate-end">
        {parts.flatMap((p, i) => {
          const piece = (
            <Text color={p.color} weight={p.isBold ? 'bold' : 'regular'}>
              {p.text}
            </Text>
          )

          return i > 0 ? ['  ', piece] : [piece]
        })}
      </Text>
    )
  })
}
