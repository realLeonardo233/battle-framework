import { useEffect, useMemo, useRef, useState } from 'react';
import { describeEffects, describeIntent, type Action, type BattleSetup, type BattleOutcome, type BattleState, type CardInstance, type Engine } from '../engine';
import { SkullIcon, SwordIcon, ShieldIcon, StarIcon } from './icons';
import { activationsFor, canPitch, canSetArsenal, canToggleDefender, has, playsFor, previewDefense, sortedForPile } from './model';
import { CardView, EquipmentView, HpBar, StatusChips, type CardMode } from './parts';
import { RichText } from './glossary';
import { InitiativePick } from './InitiativePick';
import { Ladder, PostureBar } from './posture';
import { RewardScreen } from './Rewards';
import { useBattle } from './useBattle';

interface Props {
  engine: Engine;
  setup: BattleSetup;
  title: string;
  /** Called when the player leaves the finished battle. `outcome` is null only if they quit midway. */
  onLeave: (outcome: BattleOutcome | null, then: 'menu' | 'retry') => void;
}

type Pile = 'deck' | 'graveyard' | 'pitch' | 'banished';
const PILE_NAMES: Record<Pile, string> = { deck: 'Deck', graveyard: 'Graveyard', pitch: 'Pitch pile', banished: 'Banished' };

export function Battle({ engine, setup, title, onLeave }: Props) {
  const reg = engine.reg;
  const { shown: s, busy, legal, log, popups, flash, dispatch, skip } = useBattle(engine, setup);
  const p = s.player;
  const pend = busy ? null : s.pending;
  const [armed, setArmed] = useState<Action[] | null>(null);
  const [pile, setPile] = useState<Pile | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "end" });
  }, [log.length]);

  const preview = useMemo(() => (busy ? null : previewDefense(engine, s)), [engine, s, busy]);
  const outcome = !busy && s.phase === 'done' ? engine.outcome(s) : null;

  // Clicking something that needs a target either plays it (one possible target) or arms it.
  const choose = (actions: Action[]) => {
    if (actions.length === 1) void dispatch(actions[0] as Action);
    else if (actions.length > 1) setArmed(actions);
  };
  const act = (a: Action) => {
    setArmed(null);
    void dispatch(a);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || s.pending?.kind === 'initiative') return;
      if (busy) {
        if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') skip();
      } else if (e.key === 'Escape') {
        if (armed) setArmed(null);
        else if (pile) setPile(null);
        else if (has(legal, 'cancel')) void dispatch({ type: 'cancel' });
      } else if (e.key === 'Enter' && has(legal, 'confirmDefense')) void dispatch({ type: 'confirmDefense' });
      else if ((e.key === 'e' || e.key === 'E') && has(legal, 'endTurn')) act({ type: 'endTurn' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ----- how each hand card behaves right now ------------------------------------------
  const handCard = (ci: CardInstance, from: 'hand' | 'arsenal') => {
    const def = reg.cards.get(ci.defId);
    if (!def) return null;
    let mode: CardMode = null;
    let enabled = false;
    let onClick: (() => void) | undefined;
    let selected = false;
    let corner: React.ReactNode;
    const plays = playsFor(legal, ci.id);
    switch (pend?.kind) {
      case 'main':
        mode = 'play';
        enabled = plays.length > 0;
        onClick = () => choose(plays);
        break;
      case 'pay':
        mode = 'pitch';
        enabled = canPitch(legal, ci.id);
        onClick = () => act({ type: 'pitch', cardId: ci.id });
        break;
      case 'defend':
        mode = 'defend';
        enabled = canToggleDefender(legal, ci.id);
        selected = !!s.combat?.selected.includes(ci.id);
        onClick = () => act({ type: 'toggleDefender', id: ci.id });
        if (plays.length) corner = <button className="mini-btn" onClick={() => choose(plays)}>Play</button>;
        break;
      case 'arsenal':
        mode = 'arsenal';
        enabled = from === 'hand' && canSetArsenal(legal, ci.id);
        onClick = () => act({ type: 'setArsenal', cardId: ci.id });
        break;
      case 'choose':
        mode = 'choose';
        enabled = pend.request.options.some((o) => o.id === ci.id);
        onClick = () => act({ type: 'choose', optionId: ci.id });
        break;
      default:
        mode = busy ? null : 'play';
    }
    return (
      <CardView key={ci.id} reg={reg} def={def} mode={mode} enabled={enabled} selected={selected} onClick={onClick} corner={corner} tag={from === 'arsenal' ? 'Arsenal' : undefined} />
    );
  };

  const targetable = (id: string) => !!armed?.some((a) => (a.type === 'play' || a.type === 'activate') && a.targetId === id);
  const armedName = (() => {
    const a = armed?.[0];
    if (!a) return '';
    if (a.type === 'play') return reg.cards.get([...p.hand, ...p.arsenal].find((c) => c.id === a.cardId)?.defId ?? '')?.name ?? 'card';
    if (a.type === 'activate') return 'ability';
    return '';
  })();

  const enemyName = (id: string) => s.enemies.find((e) => e.id === id)?.name ?? id;

  return (
    <div className="battle">
      {s.pending?.kind === 'initiative' && !busy && <InitiativePick onPick={(initiative) => act({ type: 'chooseInitiative', initiative })} onBack={() => onLeave(null, 'menu')} />}
      <header className="topbar">
        <button className="btn ghost" onClick={() => onLeave(null, 'menu')}>← Menu</button>
        <h1>{title}</h1>
        <span className="turn">Turn {s.turn}</span>
        {busy && <button className="btn" onClick={skip}>Skip animation (Space)</button>}
      </header>

      <main className="board">
        {/* ------------------------------------------------ enemies */}
        <section className="enemies" aria-label="Enemies">
          {s.enemies.map((e) => {
            const intent = reg.enemies.get(e.defId)?.intents.find((i) => i.id === e.intent);
            const attacks = intent?.actions.some((a) => a.op === 'attack');
            const blocks = intent?.actions.some((a) => a.op === 'block');
            const Icon = attacks ? SwordIcon : blocks ? ShieldIcon : StarIcon;
            const canTarget = targetable(e.id);
            return (
              <div
                key={e.id}
                className={`enemy ${e.dead ? 'dead' : ''} ${canTarget ? 'targetable' : ''} ${s.combat?.attackerId === e.id ? 'attacking' : ''}`}
                onClick={() => {
                  if (!canTarget || !armed) return;
                  const a = armed.find((x) => (x.type === 'play' || x.type === 'activate') && x.targetId === e.id);
                  if (a) act(a);
                }}
                role={canTarget ? 'button' : undefined}
              >
                <div className="floaters">
                  {popups.filter((x) => x.target === e.id).map((x) => <span key={x.id} className={`floater ${x.tone}`}>{x.text}</span>)}
                </div>
                <div key={flash[e.id] ?? 0} className={flash[e.id] ? 'shake' : ''}>
                  <h2>{e.dead ? <SkullIcon /> : null} {e.name}</h2>
                  <HpBar hp={e.hp} maxHp={e.maxHp} block={e.block} />
                  <StatusChips reg={reg} statuses={e.statuses} />
                  {!e.dead && <PostureBar reg={reg} e={e} />}
                  {!e.dead && e.posture && <Ladder reg={reg} s={s} e={e} />}
                  {!e.dead && !e.posture && (
                    <div className={`intent ${attacks ? 'is-attack' : blocks ? 'is-block' : ''}`} title="What it will do on its turn">
                      <span className="intent-icon"><Icon /></span>
                      <span className="intent-text"><RichText reg={reg} text={describeIntent(reg, s, e).replace(/:\s*$/, "")} /></span>
                    </div>
                  )}
                  {canTarget && <div className="target-hint">Click to target</div>}
                </div>
              </div>
            );
          })}
        </section>

        {/* ------------------------------------------------ prompt */}
        <section className="prompt" aria-live="polite">
          {busy ? (
            <span className="muted">Resolving…</span>
          ) : armed ? (
            <>
              <span>Choose a target for <b>{armedName}</b></span>
              <button className="btn" onClick={() => setArmed(null)}>Cancel (Esc)</button>
            </>
          ) : pend?.kind === 'main' ? (
            <>
              <span>
                Your turn. <span className="muted">Click a card to play it; its cost is paid by pitching other cards. Left-over resources carry to the end of the turn.</span>
              </span>
              <button className="btn primary" onClick={() => act({ type: 'endTurn' })}>End turn (E)</button>
            </>
          ) : pend?.kind === 'pay' ? (
            <>
              <span>
                Paying for <b>{pend.play.kind === 'card' ? reg.cards.get([...p.hand, ...p.arsenal, ...p.inPlay].find((c) => c.id === (pend.play as { cardId: string }).cardId)?.defId ?? '')?.name ?? 'card' : 'ability'}</b>:
                {' '}have <b>{p.resources}</b> of <b>{pend.cost}</b>. <span className="muted">Click cards in your hand to pitch them.</span>
              </span>
              <button className="btn" onClick={() => act({ type: 'cancel' })}>Cancel (Esc)</button>
            </>
          ) : pend?.kind === 'defend' && s.combat ? (
            <>
              <span>
                <b>{enemyName(s.combat.attackerId)}</b> attacks for <b className="bad">{s.combat.power}</b>.{' '}
                Defense <b>{preview?.defense ?? 0}</b> →{' '}
                {preview && preview.hpLost > 0 ? <>you take <b className="bad">{preview.hpLost}</b></> : <b className="good">no damage</b>}.{' '}
                <span className="muted">
                  Click cards and armor to defend with them (spent cards are discarded; armor wears).
                  {s.combat.maxCardDefenders !== null && ` At most ${s.combat.maxCardDefenders} card${s.combat.maxCardDefenders === 1 ? '' : 's'} may defend.`}
                </span>
              </span>
              <button className="btn primary" onClick={() => act({ type: 'confirmDefense' })}>Confirm defense (Enter)</button>
            </>
          ) : pend?.kind === 'arsenal' ? (
            <>
              <span>
                Keep a card in your <b>arsenal</b>? <span className="muted">It stays for next turn, and can be played or used to defend.</span>
              </span>
              <button className="btn" onClick={() => act({ type: 'skipArsenal' })}>No thanks</button>
            </>
          ) : pend?.kind === 'choose' ? (
            <>
              <span><b>{pend.request.prompt}</b></span>
              <span className="options">
                {pend.request.options.map((o) => (
                  <button key={o.id} className="btn" onClick={() => act({ type: 'choose', optionId: o.id })}>{o.label}</button>
                ))}
              </span>
            </>
          ) : pend?.kind === 'reward' ? (
            <span>Victory! Choose your reward.</span>
          ) : (
            <span className="muted">{s.phase === 'done' ? 'Battle over.' : ' '}</span>
          )}
        </section>

        {/* ------------------------------------------------ player */}
        <section className="player-zone">
          <aside className="equipment" aria-label="Equipment">
            <h3>Equipment</h3>
            {p.equipment.map((q) => {
              const def = reg.equipment.get(q.defId);
              if (!def) return null;
              const defending = pend?.kind === 'defend';
              const abilities = (def.abilities ?? []).map((ab, i) => {
                const acts = activationsFor(legal, q.id, i);
                return {
                  label: ab.name,
                  text: ab.text ?? describeEffects(reg, ab.effects),
                  enabled: pend?.kind === 'main' && acts.length > 0,
                  onUse: () => choose(acts),
                };
              });
              return (
                <EquipmentView
                  key={q.id}
                  reg={reg}
                  def={def}
                  inst={q}
                  mode={defending ? 'defend' : null}
                  enabled={defending && canToggleDefender(legal, q.id)}
                  selected={!!s.combat?.selected.includes(q.id)}
                  onClick={() => act({ type: 'toggleDefender', id: q.id })}
                  abilities={abilities}
                />
              );
            })}
            {(() => {
              // Zones can repeat (two weapon zones): subtract what is worn, one zone per entry.
              const free = [...s.rules.slots];
              for (const slot of p.equipment.flatMap((q) => reg.equipment.get(q.defId)?.slots ?? [])) {
                const i = free.indexOf(slot);
                if (i >= 0) free.splice(i, 1);
              }
              return free.map((slot, i) => <div key={`${slot}${i}`} className="equip empty">{slot}: empty</div>);
            })()}
          </aside>

          <div className="hand-area">
            <div className="hand" aria-label="Hand">
              {p.hand.length === 0 && s.pending?.kind !== 'initiative' && <span className="muted empty-hand">Your hand is empty.</span>}
              {p.hand.map((ci) => handCard(ci, 'hand'))}
            </div>
          </div>

          <aside className="side">
            <h3>Arsenal</h3>
            <div className="arsenal" aria-label="Arsenal">
              {p.arsenal.map((ci) => handCard(ci, 'arsenal'))}
              {Array.from({ length: Math.max(0, s.rules.arsenalSize - p.arsenal.length) }, (_, i) => (
                <div key={i} className={`card slot ${pend?.kind === 'arsenal' ? 'slot-open' : ''}`}>
                  <span>{pend?.kind === 'arsenal' ? 'Click a card in your hand' : 'Empty'}</span>
                </div>
              ))}
            </div>
            <div className="piles">
              {(['deck', 'graveyard', 'pitch', 'banished'] as Pile[]).map((k) => (
                <button key={k} className="pile" onClick={() => setPile(k)}>
                  <b>{p[k].length}</b> {PILE_NAMES[k]}
                </button>
              ))}
            </div>
          </aside>
        </section>

        <section className="statusbar" aria-label="You">
          <div className="player-panel">
            <div className="floaters">
              {popups.filter((x) => x.target === 'player').map((x) => <span key={x.id} className={`floater ${x.tone}`}>{x.text}</span>)}
            </div>
            <div key={flash.player ?? 0} className={`pbar ${flash.player ? 'shake' : ''}`}>
              <strong>You</strong>
              <HpBar hp={p.hp} maxHp={p.maxHp} block={p.block} tone="player" />
              <span className="stat" title="Action points: each card or ability costs AP (1 by default)">AP <b>{p.ap}</b></span>
              <span className="stat" title="Floating resources, from pitched cards. They last until the end of your turn.">Resources <b>{p.resources}</b></span>
              <StatusChips reg={reg} statuses={p.statuses} />
            </div>
          </div>
        </section>
      </main>

      <aside className="log" aria-label="Battle log">
        <h3>Log</h3>
        <div className="log-lines">
          {log.map((l, i) => <div key={i} className={l.kind === 'turn' ? 'log-turn' : 'log-line'}>{l.text}</div>)}
          <div ref={logEnd} />
        </div>
      </aside>

      {pile && <PileModal engine={engine} state={s} pile={pile} onClose={() => setPile(null)} />}
      {!busy && s.pending?.kind === 'reward' && <RewardScreen engine={engine} state={s} legal={legal} dispatch={(a) => void dispatch(a)} />}
      {outcome && <ResultScreen engine={engine} state={s} outcome={outcome} onLeave={(then) => onLeave(outcome, then)} />}
    </div>
  );
}

function PileModal({ engine, state, pile, onClose }: { engine: Engine; state: BattleState; pile: Pile; onClose: () => void }) {
  const cards = sortedForPile(engine.reg, state.player[pile]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{PILE_NAMES[pile]} ({cards.length})</h2>
          <button className="btn" onClick={onClose}>Close (Esc)</button>
        </div>
        {pile === 'deck' && <p className="muted">Shown in name order, not draw order.</p>}
        <div className="grid">
          {cards.length === 0 && <span className="muted">Empty.</span>}
          {cards.map((c) => {
            const def = engine.reg.cards.get(c.defId);
            return def ? <CardView key={c.id} reg={engine.reg} def={def} size="mini" /> : null;
          })}
        </div>
      </div>
    </div>
  );
}

function ResultScreen({ engine, state, outcome, onLeave }: { engine: Engine; state: BattleState; outcome: BattleOutcome; onLeave: (then: 'menu' | 'retry') => void }) {
  const won = outcome.result === 'victory';
  const broken = outcome.equipment.filter((e) => e.destroyed);
  return (
    <div className="overlay">
      <div className="modal result">
        <h2 className={won ? 'good' : 'bad'}>{won ? 'Victory' : 'Defeat'}</h2>
        <p>
          {won ? 'Won' : 'Lost'} in <b>{outcome.turns}</b> turn{outcome.turns === 1 ? '' : 's'} with <b>{outcome.hp}</b> HP left.
        </p>
        {won && (
          <ul>
            {outcome.rewards.length === 0 && <li className="muted">No reward taken.</li>}
            {outcome.rewards.map((r, i) => <li key={i}>{engine.rewardLabel(r)}</li>)}
          </ul>
        )}
        {broken.length > 0 && (
          <p className="muted">Destroyed: {broken.map((b) => engine.reg.equipment.get(b.defId)?.name ?? b.defId).join(', ')}</p>
        )}
        <div className="row">
          {won ? (
            <button className="btn primary" onClick={() => onLeave('menu')}>Keep this progress</button>
          ) : (
            <button className="btn primary" onClick={() => onLeave('menu')}>Back to menu</button>
          )}
          <button className="btn" onClick={() => onLeave('retry')}>Retry this fight</button>
        </div>
        {state.endReason && <p className="muted">{state.endReason}</p>}
      </div>
    </div>
  );
}
