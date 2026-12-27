import { describe, expect, it } from 'vitest';
import { ContentError, createEngine, createRegistry, fx, type ContentPack } from '../src/engine';
import { contentPack } from '../src/content';
import { testEngine } from './helpers';

describe('content validation', () => {
  it('accepts the example content and the test pack', () => {
    expect(() => createEngine(contentPack)).not.toThrow();
    expect(() => testEngine()).not.toThrow();
  });

  it('reports every problem at once with a useful message', () => {
    const bad: ContentPack = {
      cards: [
        { id: 'a', name: 'a', type: 'attack', cost: 1, pitch: 1, effects: [{ op: 'dmaage', amount: 1 }] },
        { id: 'b', name: 'b', type: 'attack', cost: 1, pitch: 1, effects: [fx.damage(2)] }, // aims at 'target' but no targeting
        { id: 'c', name: 'c', type: 'action', cost: 1, pitch: 1, effects: [{ op: 'damage', amount: 1, to: 'allEnemies', oops: () => 1 }] },
        { id: 'd', name: 'd', type: 'reaction', cost: 0, pitch: 1, effects: [] },
        { id: 'e', name: 'e', type: 'action', cost: 0, pitch: 1, effects: [fx.status('nope')] },
        { id: 'a', name: 'again', type: 'action', cost: 0, pitch: 1, effects: [] },
        { id: 'f', name: 'f', type: 'action', cost: 0.5, pitch: 1, effects: [], keywords: ['ghost'] },
      ],
      enemies: [
        { id: 'x', name: 'x', maxHp: 5, intents: [{ id: 'i', name: 'i', actions: [] }], pattern: { type: 'cycle', order: ['zzz'] } },
        { id: 'y', name: 'y', maxHp: 5, intents: [{ id: 'i', name: 'i', actions: [fx.damage(1)] }], pattern: { type: 'custom', picker: 'missing' } },
      ],
      statuses: [{ id: 's', name: 's', triggers: [{ on: 'bogus' as never, effects: [fx.damage(1)] }] }],
      rewardTables: [{ id: 't', picks: 1, entries: [{ weight: 1, kind: 'nothing' }] }],
    };
    let err: unknown;
    try {
      createRegistry(bad);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ContentError);
    const text = (err as ContentError).problems.join('\n');
    expect(text).toContain("unknown effect op 'dmaage'");
    expect(text).toContain("aims at 'target' but nothing is targeted");
    expect(text).toContain('plain JSON data');
    expect(text).toContain("reaction cards need a 'window'");
    expect(text).toContain("unknown status 'nope'");
    expect(text).toContain("duplicate card id 'a'");
    expect(text).toContain('cost must be an integer');
    expect(text).toContain("unknown keyword 'ghost'");
    expect(text).toContain("references unknown intent 'zzz'");
    expect(text).toContain("unknown intent picker 'missing'");
    expect(text).toContain("unknown event 'bogus'");
    expect(text).toContain("needs an explicit 'to'");
    expect(text).toContain("unknown reward kind 'nothing'");
    expect((err as ContentError).problems.length).toBeGreaterThanOrEqual(12);
  });

  it('rejects the player using the enemy-only attack op', () => {
    expect(() =>
      createRegistry({ cards: [{ id: 'z', name: 'z', type: 'attack', cost: 0, pitch: 1, effects: [fx.attack(3)] }] }),
    ).toThrow(/'attack' is for enemies/);
  });

  it('does not let a pack redefine a built-in effect op', () => {
    expect(() => createRegistry({ effects: { damage: { run() {} } } })).toThrow(/duplicate effect op 'damage'/);
  });
});
