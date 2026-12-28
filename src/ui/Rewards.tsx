import { useEffect, useState } from 'react';
import type { Action, BattleState, Engine, RewardOption } from '../engine';
import { RichText } from './glossary';
import { has } from './model';
import { CardView } from './parts';

interface Props {
  engine: Engine;
  state: BattleState;
  legal: Action[];
  dispatch: (a: Action) => void;
}

/** The reward screen(s) after a victory. Options come from the engine; this only draws them. */
export function RewardScreen({ engine, state, legal, dispatch }: Props) {
  const pend = state.pending;
  // Retune is two steps: first which card (one tile per card), then which direction (up/down).
  const [card, setCard] = useState<string | null>(null);
  const drilledNow = pend?.kind === 'reward' && pend.back !== null;
  useEffect(() => {
    if (!drilledNow) setCard(null);
  }, [drilledNow]);
  if (pend?.kind !== 'reward') return null;
  const reg = engine.reg;
  const drilled = pend.back !== null;
  const retuneStep = drilled && pend.options.every((o) => o.kind === 'retune' && o.from !== undefined);
  const cardIds = retuneStep ? [...new Set(pend.options.map((o) => o.from as string))] : [];
  const title = retuneStep ? (card ? `Retune ${reg.cards.get(card)?.name ?? card}` : 'Choose a card to retune') : drilled ? 'Choose what to replace' : pend.stages > 1 ? `Reward ${pend.stage + 1} of ${pend.stages}` : 'Choose a reward';

  const tile = (opt: RewardOption, index: number) => {
    const details = engine.rewardDetail(opt, state.player.equipment, state.rules);
    let art: React.ReactNode = null;
    if (opt.kind === 'card') {
      const def = reg.cards.get(opt.defId);
      art = def ? <CardView reg={reg} def={def} /> : null;
    } else if (opt.kind === 'retune' && opt.from !== undefined) {
      const from = reg.cards.get(opt.from);
      const to = reg.cards.get(opt.to);
      art = from && to ? (
        <div className="retune">
          <CardView reg={reg} def={from} size="mini" />
          <span className="arrow">→</span>
          <CardView reg={reg} def={to} size="mini" />
        </div>
      ) : null;
    }
    const headline = opt.kind === 'retune' && opt.from !== undefined ? `Pitch ${reg.cards.get(opt.from)?.pitch} → ${reg.cards.get(opt.to)?.pitch}` : opt.kind === 'card' ? null : engine.rewardLabel(opt);
    return (
      <button key={index} className={`tile kind-${opt.kind}`} onClick={() => dispatch({ type: 'pickReward', index })}>
        {headline && <strong>{headline}</strong>}
        {art}
        {/* Card text is already on the card; other kinds list their detail lines. */}
        {opt.kind !== 'card' && opt.kind !== 'retune' && details.map((d, i) => <span key={i} className="tile-line"><RichText reg={reg} text={d} /></span>)}
        {opt.kind === 'retune' && opt.from === undefined && details.map((d, i) => <span key={i} className="tile-line"><RichText reg={reg} text={d} /></span>)}
      </button>
    );
  };

  return (
    <div className="overlay">
      <div className="modal reward">
        <h2>{title}</h2>
        {retuneStep && !card ? (
          <div className="tiles">
            {cardIds.map((id) => {
              const def = reg.cards.get(id);
              return def ? (
                <button key={id} className="tile" onClick={() => setCard(id)}>
                  <CardView reg={reg} def={def} />
                </button>
              ) : null;
            })}
          </div>
        ) : (
          <div className={`tiles ${drilled ? 'dense' : ''}`}>
            {pend.options.map((o, i) => (retuneStep && o.from !== card ? null : tile(o, i)))}
          </div>
        )}
        <div className="row">
          {has(legal, 'cancel') && <button className="btn" onClick={() => (card ? setCard(null) : dispatch({ type: 'cancel' }))}>← Back</button>}
          {has(legal, 'skipReward') && <button className="btn" onClick={() => dispatch({ type: 'skipReward' })}>Skip this reward</button>}
        </div>
      </div>
    </div>
  );
}
