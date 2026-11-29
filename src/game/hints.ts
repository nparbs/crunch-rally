// First-race hints. Each one is shown once, then remembered.

import { type KV, browserKV } from './records';

export type HintId = 'start' | 'drift' | 'boost' | 'item';

export const HINTS: Record<HintId, { touch: string; keys: string }> = {
  start: { touch: 'Hold GAS as GO! lands for a rocket start', keys: 'Hold ↑ as GO! lands for a rocket start' },
  drift: { touch: 'Hold DRIFT in a bend', keys: 'Hold SPACE in a bend to drift' },
  boost: { touch: 'Let go of DRIFT to boost!', keys: 'Let go of SPACE to boost!' },
  item: { touch: 'Tap ITEM to use it. Hold it to trail it behind you', keys: 'Press E to use it. Hold it to trail it behind you' },
};

export class Hints {
  private seen: Set<string>;

  constructor(private kv: KV = browserKV) {
    let list: unknown = [];
    try {
      list = JSON.parse(kv.get('hints') ?? '[]');
    } catch {
      /* damaged */
    }
    this.seen = new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  }

  has(id: HintId): boolean {
    return this.seen.has(id);
  }

  /** True the first time only, and remembers it. */
  take(id: HintId): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.kv.set('hints', JSON.stringify([...this.seen]));
    return true;
  }

  text(id: HintId, touch: boolean): string {
    return touch ? HINTS[id].touch : HINTS[id].keys;
  }
}
