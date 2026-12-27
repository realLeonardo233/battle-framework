import { useCallback, useMemo, useRef, useState } from 'react';
import { formatEvent, type Action, type BattleSetup, type BattleState, type Engine, type GameEvent } from '../engine';
import { damagedEntities, planPlayback, popupsFor, type Popup } from './model';

export interface LogLine {
  text: string;
  /** 'turn' lines are headers. */
  kind: 'turn' | 'line';
}

/** Event log lines for a batch of events (blank lines and unnamed events are dropped). */
function toLines(engine: Engine, state: BattleState, events: GameEvent[]): LogLine[] {
  const out: LogLine[] = [];
  for (const e of events) {
    if (e.type === 'turnStart') out.push({ kind: 'turn', text: `Turn ${e.turn}: ${e.side === 'player' ? 'your turn' : 'enemy turn'}` });
    else {
      const t = formatEvent(engine.reg, state, e);
      if (t && t.trim()) out.push({ kind: 'line', text: t.trim() });
    }
  }
  return out;
}

/**
 * Owns one battle: the true state (what the engine says) and what is drawn right now (which lags
 * behind while an enemy turn is replayed beat by beat). All rules live in the engine; this only
 * plays the engine's answers back at a readable speed.
 */
export function useBattle(engine: Engine, setup: BattleSetup) {
  const init = useMemo(() => engine.start(setup), [engine, setup]);
  const real = useRef<BattleState>(init.state);
  const [shown, setShown] = useState<BattleState>(init.state);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogLine[]>(() => toLines(engine, init.state, init.events));
  const [popups, setPopups] = useState<Popup[]>([]);
  const [flash, setFlash] = useState<Record<string, number>>({});
  const busyRef = useRef(false);
  const skipRef = useRef(false);
  const wake = useRef<(() => void) | null>(null);
  const nextId = useRef(1);

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      wake.current = () => {
        clearTimeout(t);
        resolve();
      };
    });

  const spawn = useCallback((items: Omit<Popup, 'id'>[]) => {
    if (!items.length) return;
    const withIds = items.map((p) => ({ ...p, id: nextId.current++ }));
    setPopups((cur) => [...cur, ...withIds]);
    setTimeout(() => setPopups((cur) => cur.filter((p) => !withIds.some((w) => w.id === p.id))), 1500);
  }, []);

  const dispatch = useCallback(
    async (action: Action) => {
      if (busyRef.current) return;
      const r = engine.apply(real.current, action, { frames: true });
      real.current = r.state;
      const steps = planPlayback(r.frames ?? []);
      let logged = 0;
      busyRef.current = true;
      skipRef.current = false;
      setBusy(true);

      for (const step of steps) {
        if (skipRef.current) break;
        setShown({ ...step.state, pending: null }); // mid-resolution board: display only
        const span = r.events.slice(step.from, step.to + 1);
        setLog((cur) => [...cur, ...toLines(engine, step.state, span)]);
        logged = step.to + 1;
        spawn(span.flatMap((e) => popupsFor(engine.reg, step.state, e)));
        const hit = damagedEntities(span);
        if (hit.length) setFlash((cur) => Object.fromEntries([...Object.entries(cur), ...hit.map((id) => [id, (cur[id] ?? 0) + 1] as const)]));
        await sleep(step.delay);
      }

      const rest = r.events.slice(logged);
      if (rest.length) setLog((cur) => [...cur, ...toLines(engine, r.state, rest)]);
      setShown(r.state);
      busyRef.current = false;
      setBusy(false);
    },
    [engine, spawn],
  );

  /** Jump past the replay straight to the result. */
  const skip = useCallback(() => {
    skipRef.current = true;
    wake.current?.();
  }, []);

  const legal = useMemo(() => (busy ? [] : engine.legalActions(shown)), [engine, shown, busy]);

  return { shown, busy, legal, log, popups, flash, dispatch, skip };
}
