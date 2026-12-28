import type { CSSProperties, ReactNode } from 'react';
import { slotLabel, describeCard, describeEffects, type CardDef, type EquipmentDef, type EquipmentInstance, type Registry } from '../engine';
import { equipmentDefense } from './model';
import { RichText, Term } from './glossary';
import { BoltIcon, ShieldIcon, StarIcon, SwordIcon } from './icons';

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/** What the card is being asked to do right now (drives the glow and the cursor). */
export type CardMode = 'play' | 'pitch' | 'defend' | 'arsenal' | 'choose' | null;

export interface CardProps {
  reg: Registry;
  def: CardDef;
  mode?: CardMode;
  /** The card can be clicked right now. */
  enabled?: boolean;
  selected?: boolean;
  /** Small caption over the card ("Arsenal"). */
  tag?: string;
  /** Rendered scaled down, for lists and the reward screen. */
  size?: 'normal' | 'mini';
  onClick?: () => void;
  /** Extra control pinned to the card (e.g. a reaction's Play button). */
  corner?: ReactNode;
}

const TYPE_ICON = { attack: SwordIcon, action: StarIcon, reaction: BoltIcon } as const;

export function CardView({ reg, def, mode = null, enabled = false, selected = false, tag, size = 'normal', onClick, corner }: CardProps) {
  const Icon = TYPE_ICON[def.type];
  const defaultAp = def.type === 'reaction' ? 0 : 1;
  const ap = def.ap ?? defaultAp;
  const text = describeCard(reg, def);
  const classes = ['card', `type-${def.type}`, size === 'mini' ? 'mini' : '', enabled ? `can can-${mode}` : '', selected ? 'selected' : '', !enabled && mode ? 'dim' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className={classes}
      onClick={enabled ? onClick : undefined}
      role={enabled ? 'button' : undefined}
      tabIndex={enabled ? 0 : undefined}
      onKeyDown={(e) => enabled && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick?.())}
    >
      {tag && <div className="card-tag">{tag}</div>}
      <div className="card-head">
        <span className="cost" title="Resources to play">{def.cost}</span>
        <span className={`card-name name-pitch-${def.pitch}`}>{def.name}</span>
        <span className={`pitch pitch-${def.pitch}`} title={def.pitch ? `Pitch: gives ${def.pitch} resource` : 'Cannot be pitched'}>
          {def.pitch}
        </span>
      </div>
      <div className="card-art">
        <Icon />
      </div>
      <div className="card-type">
        {def.type}
        {ap !== defaultAp && <span className="ap"> · {ap} AP</span>}
      </div>
      <div className="card-text"><RichText reg={reg} text={text} /></div>
      <div className="card-foot">
        {(def.keywords ?? []).map((k) => (
          <span key={k} className="kw">
            <Term name={reg.keywords.get(k)?.label ?? k} text={reg.keywords.get(k)?.text ?? ''}>{reg.keywords.get(k)?.label ?? k}</Term>
          </span>
        ))}
        <span className="defense" title="Defense when used to defend">
          <ShieldIcon />
          {def.defense ?? 0}
        </span>
      </div>
      {corner && <div className="card-corner" onClick={(e) => e.stopPropagation()}>{corner}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

export interface EquipmentProps {
  reg: Registry;
  def: EquipmentDef;
  inst?: EquipmentInstance;
  mode?: 'defend' | null;
  enabled?: boolean;
  selected?: boolean;
  onClick?: () => void;
  /** Abilities as buttons, with whether each can be used now. */
  abilities?: { label: string; text: string; enabled: boolean; onUse: () => void }[];
}

export function EquipmentView({ reg, def, inst, mode = null, enabled = false, selected = false, onClick, abilities = [] }: EquipmentProps) {
  const broken = !!inst?.destroyed;
  const now = inst ? equipmentDefense(reg, def.id, inst.defenseCounters) : (def.defense ?? 0);
  const base = def.defense ?? 0;
  const wear = def.wear ?? 'counter';
  const classes = ['equip', broken ? 'broken' : '', enabled ? `can can-${mode}` : '', selected ? 'selected' : '', !enabled && mode ? 'dim' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} onClick={enabled ? onClick : undefined} role={enabled ? 'button' : undefined} tabIndex={enabled ? 0 : undefined}>
      <div className="equip-head">
        <span className="equip-slot">{slotLabel(def)}</span>
        <span className="equip-name">{def.name}</span>
      </div>
      {broken ? (
        <div className="equip-broken">Destroyed</div>
      ) : (
        base > 0 && (
          <div className="equip-def" title={wear === 'none' ? 'Never wears out' : wear === 'breakOnBlock' ? 'Destroyed after one use' : 'Loses 1 defense each time it defends'}>
            <ShieldIcon />
            <b>{now}</b>
            {wear === 'counter' && (
              <span className="pips">
                {Array.from({ length: base }, (_, i) => <i key={i} className={i < now ? 'on' : ''} />)}
              </span>
            )}
            {wear === 'none' && <span className="muted">no wear</span>}
            {wear === 'breakOnBlock' && <span className="muted">one use</span>}
          </div>
        )
      )}
      {!broken && (def.triggers ?? []).map((t, i) => (
        <div key={i} className="equip-text"><RichText reg={reg} text={t.text ?? `When ${t.on}: ${describeEffects(reg, t.effects)}`} /></div>
      ))}
      {!broken && def.text && <div className="equip-text"><RichText reg={reg} text={def.text} /></div>}
      {!broken && abilities.map((a, i) => (
        <button key={i} className="ability" disabled={!a.enabled} onClick={(e) => (e.stopPropagation(), a.onUse())}>
          <b>{a.label}</b>
          <span><RichText reg={reg} text={a.text} /></span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Statuses, bars, popups
// ---------------------------------------------------------------------------

export function StatusChips({ reg, statuses }: { reg: Registry; statuses: Record<string, number> }) {
  const entries = Object.entries(statuses).filter(([, n]) => n > 0);
  if (!entries.length) return null;
  return (
    <div className="statuses">
      {entries.map(([id, n]) => {
        const def = reg.statuses.get(id);
        return (
          <span key={id} className={`status ${def?.debuff ? 'debuff' : 'buff'}`}>
            <Term name={def?.name ?? id} text={def?.text ?? ''}>{def?.name ?? id}</Term> <b>{n}</b>
          </span>
        );
      })}
    </div>
  );
}

export function HpBar({ hp, maxHp, block, tone = 'enemy' }: { hp: number; maxHp: number; block?: number; tone?: 'enemy' | 'player' }) {
  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const style: CSSProperties = { width: `${pct}%` };
  return (
    <div className={`hpbar ${tone}`} aria-label={`HP ${hp} of ${maxHp}`}>
      <div className="hpfill" style={style} />
      <span className="hptext">{hp} / {maxHp}</span>
      {!!block && block > 0 && (
        <span className="blockbadge" title="Block: absorbs damage until your next turn">
          <ShieldIcon /> {block}
        </span>
      )}
    </div>
  );
}
