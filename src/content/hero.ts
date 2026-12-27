import type { Loadout } from '../engine';

/** The starting loadout of the example hero. A run layer would carry/modify this between battles. */
export function starterLoadout(): Loadout {
  return {
    name: 'Wanderer',
    maxHp: 40,
    hp: 40,
    handSize: 4,
    deck: [
      'strike_1', 'strike_2', 'strike_2', 'strike_3', 'strike_3',
      'jab_1', 'jab_2', 'jab_3',
      'heavy_1', 'heavy_2', 'heavy_3',
      'brace_2', 'brace_3',
      'second_wind_2', 'second_wind_3',
      'expose_2',
      'sweep_3',
      'sift_3',
    ],
    equipment: [
      { defId: 'short_sword', defenseCounters: 0, destroyed: false },
      { defId: 'leather_cap', defenseCounters: 0, destroyed: false },
      { defId: 'chain_vest', defenseCounters: 0, destroyed: false },
      { defId: 'shin_guards', defenseCounters: 0, destroyed: false },
    ],
  };
}
