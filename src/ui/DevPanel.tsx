import { useMemo, useState } from 'react';
import { defaultRules, equipOrReplace, equipPlans, slotLabel, type Engine, type Loadout } from '../engine';

interface Props {
  engine: Engine;
  loadout: Loadout;
  onChange: (l: Loadout) => void;
}

/** Number box that only commits whole numbers inside [min, max]. */
function Num({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (n: number) => void }) {
  return (
    <label className="dev-num">
      {label}
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const n = Number.parseInt(e.target.value, 10);
          if (Number.isFinite(n)) onCommit(Math.max(min, Math.min(max, n)));
        }}
      />
    </label>
  );
}

/** Dev mode: edit the carried loadout (HP, hand size, deck, equipment) with no restrictions beyond "the engine can start a battle with it". */
export function DevPanel({ engine, loadout, onChange }: Props) {
  const reg = engine.reg;
  const [filter, setFilter] = useState('');

  const cards = useMemo(() => [...reg.cards.values()].sort((a, b) => a.name.localeCompare(b.name) || a.pitch - b.pitch), [reg]);
  const gear = useMemo(() => [...reg.equipment.values()].sort((a, b) => a.name.localeCompare(b.name)), [reg]);
  const counts = new Map<string, number>();
  for (const id of loadout.deck) counts.set(id, (counts.get(id) ?? 0) + 1);

  const setCount = (id: string, n: number) => {
    const rest = loadout.deck.filter((x) => x !== id);
    onChange({ ...loadout, deck: [...rest, ...Array<string>(Math.max(0, n)).fill(id)] });
  };
  const q = filter.trim().toLowerCase();
  const shown = cards.filter((c) => !q || c.name.toLowerCase().includes(q) || c.id.includes(q) || c.type.includes(q) || (c.keywords ?? []).some((k) => k.toLowerCase().includes(q)));

  let problem: string | null = null;
  try {
    engine.validateLoadout(loadout);
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const small = loadout.deck.length < loadout.handSize;

  return (
    <div className="dev">
      <h3>Dev mode: edit loadout</h3>
      {problem && <p className="bad">{problem}</p>}
      {small && <p className="bad">Deck has fewer cards than the hand size.</p>}

      <div className="row">
        <Num label="HP" value={loadout.hp} min={1} max={loadout.maxHp} onCommit={(n) => onChange({ ...loadout, hp: n })} />
        <Num label="Max HP" value={loadout.maxHp} min={1} max={9999} onCommit={(n) => onChange({ ...loadout, maxHp: n, hp: Math.min(loadout.hp, n) })} />
        <Num label="Hand size" value={loadout.handSize} min={0} max={20} onCommit={(n) => onChange({ ...loadout, handSize: n })} />
        <button className="btn" onClick={() => onChange({ ...loadout, hp: loadout.maxHp })}>Full heal</button>
      </div>

      <h3>Equipment</h3>
      <div className="dev-list">
        {loadout.equipment.length === 0 && <span className="muted">Nothing worn.</span>}
        {loadout.equipment.map((e, i) => {
          const d = reg.equipment.get(e.defId);
          return (
            <div key={i} className="dev-row">
              <b>{d?.name ?? e.defId}</b>
              <span className="muted">{d ? slotLabel(d) : '?'}</span>
              {e.destroyed ? <span className="bad">destroyed</span> : e.defenseCounters < 0 ? <span className="muted">worn {e.defenseCounters}</span> : null}
              {(e.destroyed || e.defenseCounters < 0) && (
                <button className="btn" onClick={() => onChange({ ...loadout, equipment: loadout.equipment.map((x, j) => (j === i ? { ...x, destroyed: false, defenseCounters: 0 } : x)) })}>
                  Repair
                </button>
              )}
              <button className="btn" onClick={() => onChange({ ...loadout, equipment: loadout.equipment.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          );
        })}
      </div>
      <div className="dev-list wrap">
        {gear.map((d) => {
          const plan = equipPlans(reg, defaultRules, loadout.equipment, d)[0];
          const replaces = plan?.length ? ` (replaces ${plan.map((id) => reg.equipment.get(id)?.name ?? id).join(', ')})` : '';
          return (
            <button key={d.id} className="btn" disabled={!plan} title={plan ? `${slotLabel(d)}${replaces}` : 'Does not fit the available zones'} onClick={() => onChange(equipOrReplace(loadout, d.id, reg, defaultRules, plan))}>
              + {d.name}
              <span className="muted"> {slotLabel(d)}{replaces}</span>
            </button>
          );
        })}
      </div>

      <h3>Deck ({loadout.deck.length} cards)</h3>
      <div className="row">
        <input placeholder="Filter by name, type or keyword" value={filter} onChange={(e) => setFilter(e.target.value)} size={30} />
        <button className="btn ghost" onClick={() => window.confirm('Remove every card from the deck?') && onChange({ ...loadout, deck: [] })}>Empty deck</button>
      </div>
      <div className="dev-cards">
        {shown.map((c) => {
          const n = counts.get(c.id) ?? 0;
          return (
            <div key={c.id} className={`dev-card ${n ? 'has' : ''}`}>
              <span className={`pitch pitch-${c.pitch}`}>{c.pitch}</span>
              <span className={`dev-card-name name-pitch-${c.pitch}`}>{c.name}</span>
              <span className="muted">{c.type}</span>
              <button className="btn" disabled={n === 0} onClick={() => setCount(c.id, n - 1)} aria-label={`Remove one ${c.name}`}>−</button>
              <b className="dev-n">{n}</b>
              <button className="btn" onClick={() => setCount(c.id, n + 1)} aria-label={`Add one ${c.name}`}>+</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
