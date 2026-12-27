import { useState } from 'react';
import { encounters } from '../content';
import type { Engine, Loadout } from '../engine';
import { CardView, EquipmentView } from './parts';
import { HeartIcon } from './icons';

interface Props {
  engine: Engine;
  loadout: Loadout;
  onStart: (encounter: string, seed: number, reactions: boolean) => void;
  onRest: () => void;
  onReset: () => void;
}

export function Menu({ engine, loadout, onStart, onRest, onReset }: Props) {
  const reg = engine.reg;
  const [encounter, setEncounter] = useState('goblin');
  const [seed, setSeed] = useState(() => String(Math.floor(Math.random() * 100000)));
  const [reactions, setReactions] = useState(false);

  // Deck grouped by card, in name order, so a 30-card deck reads as a short list.
  const counts = new Map<string, number>();
  for (const id of loadout.deck) counts.set(id, (counts.get(id) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => (reg.cards.get(a[0])?.name ?? a[0]).localeCompare(reg.cards.get(b[0])?.name ?? b[0]));

  const seedNum = Number.parseInt(seed, 10);
  const go = () => onStart(encounter, Number.isFinite(seedNum) ? seedNum : Math.floor(Math.random() * 100000), reactions);

  return (
    <div className="menu">
      <header>
        <h1>Battle Framework</h1>
        <p className="muted">One battle at a time. Your deck, gear and HP carry from fight to fight.</p>
      </header>

      <section className="panel">
        <h2>Pick a fight</h2>
        <div className="encounters">
          {Object.entries(encounters).map(([id, e]) => (
            <button key={id} className={`enc ${id === encounter ? 'sel' : ''}`} onClick={() => setEncounter(id)}>
              <b>{e.name}</b>
              <span className="muted">{e.enemies.map((n) => reg.enemies.get(n)?.name ?? n).join(', ')}</span>
            </button>
          ))}
        </div>
        <div className="row">
          <label>
            Seed <input value={seed} onChange={(e) => setSeed(e.target.value)} size={8} />
          </label>
          <button className="btn" onClick={() => setSeed(String(Math.floor(Math.random() * 100000)))}>Random</button>
          <label title="Turns on the optional reaction window when defending, and adds two Parry cards to the deck for this fight.">
            <input type="checkbox" checked={reactions} onChange={(e) => setReactions(e.target.checked)} /> Reaction window (demo)
          </label>
          <button className="btn primary big" onClick={go}>Start fight</button>
        </div>
      </section>

      <section className="panel">
        <h2>
          Your loadout <span className="hpline"><HeartIcon /> {loadout.hp} / {loadout.maxHp}</span>
        </h2>
        <div className="row">
          {loadout.hp < loadout.maxHp && <button className="btn" onClick={onRest}>Rest (heal to full)</button>}
          <button className="btn ghost" onClick={() => window.confirm('Throw away your deck and gear and start over?') && onReset()}>Reset to starter</button>
        </div>
        <h3>Equipment</h3>
        <div className="equip-row">
          {loadout.equipment.map((e, i) => {
            const def = reg.equipment.get(e.defId);
            return def ? <EquipmentView key={i} reg={reg} def={def} inst={{ id: String(i), defId: e.defId, defenseCounters: e.defenseCounters, destroyed: e.destroyed }} /> : null;
          })}
        </div>
        <h3>Deck ({loadout.deck.length} cards)</h3>
        <div className="deck-grid">
          {groups.map(([id, n]) => {
            const def = reg.cards.get(id);
            return def ? (
              <div key={id} className="deck-item">
                <CardView reg={reg} def={def} size="mini" />
                {n > 1 && <span className="count">×{n}</span>}
              </div>
            ) : null;
          })}
        </div>
      </section>
    </div>
  );
}
