import { Fragment, useSyncExternalStore, type ReactNode } from 'react';
import type { Registry } from '../engine';

/** Terms the engine itself defines (statuses and keywords come from the registry, so new ones just work). */
const BUILT_IN: { term: string; text: string }[] = [
  { term: 'Block', text: 'Absorbs damage. Wears off at the start of its owner\'s next turn.' },
  { term: 'Arsenal', text: 'A card kept face up between turns. It can be played or used to defend later.' },
  { term: 'Posture', text: 'An enemy\'s balance. Every hit costs it at least 1, and it spends more to guard. Lower Posture drops it to weaker moves; at 0 it is Broken.' },
  { term: 'Broken', text: 'Posture hit 0: the enemy loses its next move (it is not delayed). Its Posture then refills but is locked while you take your next turn, and its following move is a weaker one.' },
  { term: 'Pitch', text: 'Put a card from your hand at the bottom of your deck to gain resources equal to its pitch value.' },
];

interface Glossary {
  re: RegExp | null;
  tips: Map<string, { name: string; text: string }>;
}
const cache = new WeakMap<Registry, Glossary>();

function glossaryFor(reg: Registry): Glossary {
  const hit = cache.get(reg);
  if (hit) return hit;
  const tips = new Map<string, { name: string; text: string }>();
  for (const b of BUILT_IN) tips.set(b.term.toLowerCase(), { name: b.term, text: b.text });
  for (const k of reg.keywords.values()) if (k.text) tips.set(k.label.toLowerCase(), { name: k.label, text: k.text });
  for (const s of reg.statuses.values()) if (s.text) tips.set(s.name.toLowerCase(), { name: s.name, text: s.text });
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Longest first so "Go again" wins over any shorter term inside it.
  const words = [...tips.keys()].sort((a, b) => b.length - a.length).map(esc);
  const g = { re: words.length ? new RegExp(`\\b(${words.join('|')})\\b`, 'gi') : null, tips };
  cache.set(reg, g);
  return g;
}

// ---- one shared tooltip, drawn above everything (so card/modal overflow cannot clip it) ----
interface Tip {
  name: string;
  text: string;
  x: number;
  y: number;
}
let tip: Tip | null = null;
const listeners = new Set<() => void>();
const setTip = (t: Tip | null) => {
  tip = t;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export function TipLayer() {
  const t = useSyncExternalStore(subscribe, () => tip);
  if (!t) return null;
  const w = 260;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, t.x - w / 2));
  const below = t.y < 130;
  return (
    <div className="tip" style={{ left, width: w, ...(below ? { top: t.y + 26 } : { bottom: window.innerHeight - t.y + 6 }) }} role="tooltip">
      <b>{t.name}</b>
      <div>{t.text}</div>
    </div>
  );
}

/** Wraps one known term; hover or keyboard focus shows its description. */
export function Term({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ name, text, x: r.left + r.width / 2, y: r.top });
  };
  return (
    <span
      className="term"
      tabIndex={0}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={() => setTip(null)}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={() => setTip(null)}
    >
      {children}
    </span>
  );
}

/** Plain text in which every known keyword/status/term becomes hoverable. */
export function RichText({ reg, text }: { reg: Registry; text: string }) {
  const g = glossaryFor(reg);
  if (!g.re) return <>{text}</>;
  const parts = text.split(g.re); // odd indexes are the matched terms
  return (
    <>
      {parts.map((part, i) => {
        const hit = i % 2 === 1 ? g.tips.get(part.toLowerCase()) : undefined;
        return hit ? (
          <Term key={i} name={hit.name} text={hit.text}>{part}</Term>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        );
      })}
    </>
  );
}
