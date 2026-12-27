/* The registry turns ContentPacks into lookup tables and validates them.
 * The engine always includes the built-in "core" pack (effects, conditions,
 * keywords, reward kinds); your packs add to it. Duplicate ids are errors. */

import { builtinConditions, builtinEffects, builtinKeywords } from './effects';
import { builtinRewardKinds } from './rewards';
import { validateRegistry } from './validate';
import { ContentError, type ContentPack, type Registry } from './types';

export const corePack: ContentPack = {
  effects: builtinEffects,
  conditions: builtinConditions,
  keywords: builtinKeywords,
  rewardKinds: builtinRewardKinds,
};

export function createRegistry(...packs: ContentPack[]): Registry {
  const reg: Registry = {
    cards: new Map(),
    equipment: new Map(),
    enemies: new Map(),
    statuses: new Map(),
    rewardTables: new Map(),
    keywords: new Map(),
    rewardKinds: new Map(),
    effects: new Map(),
    conditions: new Map(),
    intentPickers: new Map(),
  };
  const problems: string[] = [];

  const addList = <T extends { id: string }>(map: Map<string, T>, list: T[] | undefined, kind: string) => {
    for (const item of list ?? []) {
      if (map.has(item.id)) problems.push(`duplicate ${kind} id '${item.id}'`);
      else map.set(item.id, item);
    }
  };
  const addRecord = <T>(map: Map<string, T>, rec: Record<string, T> | undefined, kind: string) => {
    for (const [id, item] of Object.entries(rec ?? {})) {
      if (map.has(id)) problems.push(`duplicate ${kind} '${id}'`);
      else map.set(id, item);
    }
  };

  for (const pack of [corePack, ...packs]) {
    addList(reg.cards, pack.cards, 'card');
    addList(reg.equipment, pack.equipment, 'equipment');
    addList(reg.enemies, pack.enemies, 'enemy');
    addList(reg.statuses, pack.statuses, 'status');
    addList(reg.rewardTables, pack.rewardTables, 'reward table');
    addList(reg.keywords, pack.keywords, 'keyword');
    addList(reg.rewardKinds, pack.rewardKinds, 'reward kind');
    addRecord(reg.effects, pack.effects, 'effect op');
    addRecord(reg.conditions, pack.conditions, 'condition');
    addRecord(reg.intentPickers, pack.intentPickers, 'intent picker');
  }

  problems.push(...validateRegistry(reg));
  if (problems.length) throw new ContentError(problems);
  return reg;
}
