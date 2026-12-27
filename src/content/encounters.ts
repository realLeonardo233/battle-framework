/** Ready-made fights for the CLI and tests. A run layer would generate these. */
export interface Encounter {
  name: string;
  enemies: string[];
  rewardTable: string;
}

export const encounters: Record<string, Encounter> = {
  dummy: { name: 'Training Dummy', enemies: ['training_dummy'], rewardTable: 'default' },
  goblin: { name: 'Lone Goblin (tutorial)', enemies: ['goblin_scout'], rewardTable: 'default' },
  goblins: { name: 'Goblin Pack', enemies: ['goblin_raider', 'goblin_raider'], rewardTable: 'default' },
  ambush: { name: 'Ambush', enemies: ['goblin_raider', 'bone_archer'], rewardTable: 'default' },
  brute: { name: 'Cave Brute (elite)', enemies: ['cave_brute'], rewardTable: 'elite' },
  boss: { name: 'The Warden (boss)', enemies: ['warden'], rewardTable: 'boss' },
};
