export type Band = {
  waiting: { folder: string; wait: string }[]
  mine: string[]
  busy: number
  rest: number
}

declare module 'claude-code' {
  interface PluginState {
    'session-band': { band: Shaped<Band | null> }
  }
}
