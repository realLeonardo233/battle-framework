import { describeIntentDef, intentLadder, type BattleState, type EnemyState, type Registry } from '../engine';
import { boostOf } from '../engine/posture';
import { RichText } from './glossary';
import { SwordIcon, ShieldIcon, StarIcon } from './icons';

/** Segmented Posture bar. While boosted the bar is wider, with the normal maximum marked. */
export function PostureBar({ reg, e }: { reg: Registry; e: EnemyState }) {
  const p = e.posture;
  if (!p) return null;
  const boost = p.boosted ? boostOf(reg.enemies.get(e.defId)!.posture!) : 1;
  const cap = p.max * boost;
  return (
    <div className={`posture ${p.boosted ? 'is-boosted' : ''} ${p.broken ? 'is-broken' : ''}`} title="Posture: guards against hits. Empty it to break the enemy's next move.">
      <span className="posture-label"><RichText reg={reg} text="Posture" /></span>
      <span className="posture-segs">
        {Array.from({ length: cap }, (_, i) => (
          <span key={i} className={`seg ${i < p.value ? 'on' : ''} ${i >= p.max ? 'extra' : ''}`} />
        ))}
      </span>
      <span className="posture-num">{p.value}/{cap}</span>
      {p.broken && <span className="tag broken">BROKEN: skips its next move</span>}
      {!p.broken && p.boosted && <span className="tag recovering">Recovering ×{boost}: scales back next turn</span>}
    </div>
  );
}

/** The enemy's planned move and the weaker moves it falls back to as Posture drops. */
export function Ladder({ reg, s, e }: { reg: Registry; s: BattleState; e: EnemyState }) {
  const rungs = intentLadder(reg, e);
  return (
    <div className={`ladder ${e.posture?.broken ? 'is-skipped' : ''}`}>
      {rungs.map((r) => {
        const attacks = r.intent.actions.some((a) => a.op === 'attack');
        const blocks = r.intent.actions.some((a) => a.op === 'block');
        const Icon = attacks ? SwordIcon : blocks ? ShieldIcon : StarIcon;
        return (
          <div key={r.intent.id} className={`rung ${r.current ? 'current' : ''} ${r.affordable ? '' : 'unaffordable'} ${attacks ? 'is-attack' : blocks ? 'is-block' : ''}`}>
            <span className="rung-icon"><Icon /></span>
            <span className="rung-text">
              <RichText reg={reg} text={describeIntentDef(reg, s, e, r.intent).replace(/:\s*$/, '')} />
            </span>
            <span className="rung-cost" title="Posture needed to do this move">{r.cost > 0 ? `needs ${r.cost}` : 'free'}</span>
          </div>
        );
      })}
    </div>
  );
}
