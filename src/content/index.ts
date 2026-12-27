import { createEngine, type ContentPack, type Engine } from '../engine';
import { cards } from './cards';
import { enemyPack } from './enemies';
import { equipment } from './equipment';
import { rewardTables } from './rewards';
import { statuses } from './statuses';

export { starterLoadout } from './hero';
export { encounters, type Encounter } from './encounters';

/** Everything the example game ships. Add your own packs next to this one. */
export const contentPack: ContentPack = {
  cards,
  equipment,
  statuses,
  rewardTables,
  ...enemyPack,
};

export function createGameEngine(...extraPacks: ContentPack[]): Engine {
  return createEngine(contentPack, ...extraPacks);
}
