import type { Initiative } from '../engine';

interface Props {
  onPick: (i: Initiative) => void;
  onBack: () => void;
}

/**
 * Popup over the battle, shown before it begins, so the enemies and your starting hand are
 * visible while you decide who takes the first turn.
 */
export function InitiativePick({ onPick, onBack }: Props) {
  return (
    <div className="overlay light">
      <div className="modal initiative-modal">
        <h2>Who goes first?</h2>
        <div className="initiative">
          <button className="init" onClick={() => onPick('player')}>
            <b>Go first</b>
            <span className="muted">Attack right away. Posture refills when the enemy's turn begins, so your opening turn can set up or leak damage but cannot cancel its first move.</span>
          </button>
          <button className="init" onClick={() => onPick('enemy')}>
            <b>Go second</b>
            <span className="muted">Defend and observe. The enemy opens while you hold your starting hand; you draw back up to hand size before your first turn.</span>
          </button>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={onBack}>Back to menu</button>
        </div>
      </div>
    </div>
  );
}
