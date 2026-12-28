import { defaultRules, equipmentLine, type Engine, type Loadout } from '../engine';
import { HeartIcon } from './icons';
import { zoneLayout, type ZoneCell } from './model';
import { EquipmentView } from './parts';

/** Body zones in the middle column, top to bottom. Weapon zones go left and right; anything else goes underneath. */
const BODY = ['head', 'chest', 'arms', 'legs'];

function Silhouette() {
  // A-pose figure: arms and legs spread so they stay visible around the slot tiles.
  return (
    <svg className="doll-figure" viewBox="0 0 200 300" preserveAspectRatio="xMidYMin meet" aria-hidden>
      <g fill="currentColor">
        <circle cx="100" cy="30" r="22" />
        <path d="M70 58h60l22 12 36 106-16 6-30-70-6 58 14 120h-22l-14-100h-8l-14 100H70L84 160l-6-58-30 70-16-6 36-106 22-12Z" />
      </g>
    </svg>
  );
}

/** The hero in the middle, weapon zones to the left and right, armor lined up head to legs. */
export function Paperdoll({ engine, loadout }: { engine: Engine; loadout: Loadout }) {
  const reg = engine.reg;
  const cells = zoneLayout(reg, defaultRules.slots, loadout.equipment);

  const cell = (c: ZoneCell) => {
    const key = `${c.zone}${c.n}`;
    if (!c.item) return <div key={key} className="equip empty">{c.zone}: empty</div>;
    const def = reg.equipment.get(c.item.defId);
    if (!def) return null;
    if (c.linked) return <div key={key} className="equip linked">{def.name}<span className="muted"> (two-handed)</span></div>;
    return <div key={key} title={`${equipmentLine(reg, def, c.item)} ${(def.triggers ?? []).map((t) => t.text ?? '').join(' ')}`}><EquipmentView reg={reg} def={def} inst={{ id: String(c.index), defId: c.item.defId, defenseCounters: c.item.defenseCounters, destroyed: c.item.destroyed }} /></div>;
  };

  const weapons = cells.filter((c) => c.zone === 'weapon');
  const body = BODY.flatMap((z) => cells.filter((c) => c.zone === z));
  const other = cells.filter((c) => c.zone !== 'weapon' && !BODY.includes(c.zone));

  return (
    <div className="doll">
      <div className="doll-side left">{weapons[0] && cell(weapons[0])}</div>
      <div className="doll-center">
        <Silhouette />
        <div className="doll-name">
          <b>{loadout.name}</b>
          <span className="hpline"><HeartIcon /> {loadout.hp} / {loadout.maxHp}</span>
        </div>
        <div className="doll-slots">{body.map(cell)}</div>
        {other.length > 0 && <div className="doll-slots">{other.map(cell)}</div>}
      </div>
      <div className="doll-side right">{weapons.slice(1).map(cell)}</div>
    </div>
  );
}
