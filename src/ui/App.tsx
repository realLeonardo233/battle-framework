import { useMemo, useState } from 'react';
import { createGameEngine, encounters, starterLoadout } from '../content';
import type { BattleOutcome, BattleSetup, Loadout } from '../engine';
import { Battle } from './Battle';
import { TipLayer } from './glossary';
import { Menu } from './Menu';

const STORE = 'battle-framework.loadout.v1';

/** Browser storage can be missing or throw (private mode, blocked); the game just forgets then. */
function loadSaved(): Loadout {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw) as Loadout;
  } catch {
    /* fall through to a fresh start */
  }
  return starterLoadout();
}
function save(l: Loadout) {
  try {
    localStorage.setItem(STORE, JSON.stringify(l));
  } catch {
    /* ignore */
  }
}

interface Active {
  setup: BattleSetup;
  title: string;
  /** Changes on every start so React builds a fresh battle even for a retry. */
  key: number;
  encounter: string;
  /** The loadout before the demo cards were added; retry and carry-over start from this. */
  base: Loadout;
}

export function App() {
  const engine = useMemo(() => createGameEngine(), []);
  const [loadout, setLoadout] = useState<Loadout>(() => {
    const l = loadSaved();
    // A saved loadout that no longer matches the content (renamed ids...) is thrown away.
    try {
      return l.deck.every((id) => engine.reg.cards.has(id)) && l.equipment.every((e) => engine.reg.equipment.has(e.defId)) ? l : starterLoadout();
    } catch {
      return starterLoadout();
    }
  });
  const [active, setActive] = useState<Active | null>(null);
  const [counter, setCounter] = useState(1);

  const update = (l: Loadout) => {
    setLoadout(l);
    save(l);
  };

  const start = (encounter: string, seed: number, reactions: boolean, from: Loadout = loadout) => {
    const enc = encounters[encounter];
    if (!enc) return;
    const lo: Loadout = { ...from, deck: [...from.deck] };
    if (reactions) lo.deck.push('parry_2', 'parry_2');
    setCounter((c) => c + 1);
    setActive({
      key: counter,
      encounter,
      base: from,
      title: `${enc.name} · seed ${seed}`,
      setup: { seed, loadout: lo, enemies: enc.enemies, rewardTable: enc.rewardTable, initiative: 'choose', rules: reactions ? { reactionWindows: ['defend'] } : undefined },
    });
  };

  const leave = (outcome: BattleOutcome | null, then: 'menu' | 'retry') => {
    const cur = active;
    if (!cur) return;
    if (then === 'retry') {
      start(cur.encounter, Math.floor(Math.random() * 100000), !!cur.setup.rules?.reactionWindows?.length, cur.base);
      return;
    }
    if (outcome?.result === 'victory') {
      // The outcome is relative to the setup loadout; fold it into the base (without the demo parries) instead.
      const withDemo = engine.applyOutcome(cur.setup.loadout, outcome);
      const next: Loadout = { ...withDemo, deck: [...withDemo.deck] };
      if (cur.setup.rules?.reactionWindows?.length) {
        for (let n = 0; n < 2; n++) {
          const i = next.deck.lastIndexOf('parry_2');
          if (i >= 0) next.deck.splice(i, 1);
        }
      }
      update(next);
    }
    setActive(null);
  };

  return (
    <>
      {active ? (
        <Battle key={active.key} engine={engine} setup={active.setup} title={active.title} onLeave={leave} />
      ) : (
        <Menu engine={engine} loadout={loadout} onStart={start} onRest={() => update({ ...loadout, hp: loadout.maxHp })} onReset={() => update(starterLoadout())} onEdit={update} />
      )}
      <TipLayer />
    </>
  );
}
