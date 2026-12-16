import {CHAMPIONS, battleSpell, createSimGame, distance, getSignature, legalCasts, legalMoves, plannedProjectileClashes, resolveRound, restoreSimState, spellArea, type Order, type SimState, type TeamPlan} from './tactics-v18.ts';
import {duelMapId} from './arena-v17.ts';

export const STOPS = ['Firefly Ford', 'Mossbell Woods', 'The Old Steps', 'Lantern Pass', 'Moonkeep'];
const TERRAIN = ['', 'WOODS', 'STEPS', 'PASS', 'KEEP'];
export const CHARMS = {
  shell: {name: 'River shell', element: 'water', text: 'After a midair clash involving your team, both survivors heal 1 HP.'},
  wing: {name: 'Swift feather', element: 'air', text: 'Move one extra hex on the first two turns of each battle.'},
  stone: {name: 'Twin stones', element: 'earth', text: 'End a round next to each other to gain 1 Ward each.'},
  lantern: {name: 'Sun lantern', element: 'light', text: 'Block 2 damage from your first hit in the opening two turns.'},
  coal: {name: 'Pocket ember', element: 'fire', text: 'When one guards, their partner recovers 2 extra Flux.'},
  seed: {name: 'Moonseed', element: 'dark', text: 'Once per fight, a lone survivor gains 2 HP and Haste.'},
  tea: {name: 'Meadow tea', element: 'light', text: 'Heal 2 extra HP before this fight and every fight after it.'},
  kite: {name: 'Storm kite', element: 'air', text: 'End on high ground to gain Haste for your next turn.'},
} as const;
export type Charm = keyof typeof CHARMS;
export type Trail = {
  version: 1;
  seed: string;
  pair: string[];
  path: number[];
  battle: SimState;
};
export const validSeed = (value: string) => /^[A-Z0-9]{1,10}$/.test(value);
export const finalStop = (trail: Trail) => trail.path.length === STOPS.length - 1;
export const trailFinished = (trail: Trail) => trail.battle.winner !== null && (trail.battle.winner !== 0 || finalStop(trail));

function shuffled<T>(values: T[], seed: string) {
  let bits = 2166136261;
  for (const letter of seed) bits = Math.imul(bits ^ letter.charCodeAt(0), 16777619) >>> 0;
  for (let i = values.length - 1; i > 0; i--) {
    bits = (Math.imul(bits, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(bits / 4294967296 * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

export function trailChoices(seed: string, pair: string[], depth: number) {
  const pool = CHAMPIONS.map(hero => hero.id).filter(id => !pair.includes(id));
  const rivals = shuffled(pool, seed + '-party');
  const charms = shuffled(Object.keys(CHARMS) as Charm[], seed + '-loot');
  return [0, 1].map(side => {
    const index = depth === 0 ? 0 : (depth - 1) * 2 + side + 1;
    return {
      enemies: rivals.slice(index * 2, index * 2 + 2),
      charm: charms[index - 1] as Charm | undefined,
      mapId: duelMapId((depth ? 'MT-' + TERRAIN[depth] + '-' : '') + seed + '-' + index),
    };
  });
}
export function trailCharms(trail: Pick<Trail, 'seed' | 'pair' | 'path'>) {
  return trail.path.map((side, i) => trailChoices(trail.seed, trail.pair, i + 1)[side].charm!);
}
export function campHealth(hp: number, charms: Charm[]) {
  return Math.min(8, hp + 3 + (charms.includes('tea') ? 2 : 0));
}

function enterBattle(seed: string, pair: string[], path: number[], last?: SimState): Trail {
  const depth = path.length;
  const encounter = trailChoices(seed, pair, depth)[path.at(-1) ?? 0];
  const battle = createSimGame({seed: encounter.mapId, rosters: [pair, encounter.enemies]});
  const charms = trailCharms({seed, pair, path});
  for (const unit of battle.units) {
    if (unit.owner === 1) {
      unit.hp = [4, 5, 6, 7, 8][depth];
      if (depth === 4 && unit.championId === encounter.enemies[0]) unit.statuses.ward = {power: 2, turns: 1};
    } else {
      const prior = last?.units.find(hero => hero.id === unit.id);
      if (prior) unit.hp = campHealth(prior.hp, charms);
      if (charms.includes('wing')) unit.statuses.haste = {turns: 2, power: 1};
      if (charms.includes('lantern')) unit.statuses.ward = {turns: 2, power: 2};
    }
  }
  return {version: 1, seed, pair, path, battle};
}
export function startTrail(seed: string, pair: string[]) {
  if (!validSeed(seed)) throw new Error('Use up to ten letters or digits.');
  return enterBattle(seed, [...pair], []);
}
export function takeTrail(trail: Trail, side: number) {
  if (trail.battle.winner !== 0 || finalStop(trail) || ![0, 1].includes(side)) throw new Error('That path is closed.');
  return enterBattle(trail.seed, trail.pair, [...trail.path, side], trail.battle);
}

// Rivals commit before the player's draft exists. The first takes the centre,
// the second looks for a high flank. Only one offensive spell per rival per turn.
export function trailIntent(state: SimState, side: 0 | 1 = 1): TeamPlan {
  const orders: Order[] = [];
  if (state.winner !== null) return {orders};
  const targets = state.units.filter(unit => unit.owner !== side && unit.hp > 0);
  const centre = {q:0, r:0};
  const rivals = state.units.filter(unit => unit.owner === side && unit.hp > 0);
  for (const [index, unit] of rivals.entries()) {
    const target = targets[(index + Math.floor((state.round - 1) / 2)) % targets.length];
    const steps = legalMoves(state, unit.id).filter(cell =>
      !orders.some(order => order.move && !distance(order.move, cell)) &&
      !state.units.some(other => other.hp && !distance(cell, other)));
    const position = (cell: typeof steps[number]) => {
      const pressure = state.round >= 7 ? 6 : 1;
      return distance(cell, centre) * pressure + Math.abs(distance(cell,target) - (index ? 3 : 2)) * 2
        - cell.height * (index ? 2 : 1) - Number(cell.biome === 'forest') * .6;
    };
    steps.sort((a,b) => position(a) - position(b));
    const stay = state.cells.find(cell => !distance(cell,unit))!;
    const landings = [stay,...steps.slice(0,7)].sort((a,b) => position(a) - position(b));
    const kit = [...unit.loadout, getSignature(unit.championId).id];
    const spells = kit.map(id => battleSpell(state,unit.id,id)).filter(spell => spell.damage > 0);
    const first = landings[0];
    let best: Order = {unitId:unit.id,guard:true,move:first === stay ? undefined : {q:first.q,r:first.r}};
    let score = -Infinity;
    for (const cell of landings) {
      for (const [i, spell] of spells.entries()) {
        const legal = legalCasts(state, unit.id, cell, spell.id);
        const aim = legal.find(tile => !distance(tile,target)) ?? legal.sort((a,b) => distance(a,target) - distance(b,target))[0];
        if (!aim) continue;
        const footprint = spellArea(state,unit.id,spell.id,aim,cell);
        const hits = targets.filter(enemy => footprint.some(tile => !distance(tile,enemy))).length;
        if (!hits) continue;
        const value = hits * 2 + spell.damage + (distance(aim,target) === 0 ? 2 : 0)
          + ((state.round+index) % spells.length === i ? 1.5 : 0) - position(cell) * .75;
        if (value <= score) continue;
        const candidate = {unitId:unit.id, move:cell === stay ? undefined : {q:cell.q,r:cell.r}, spellId:spell.id,cast:{q:aim.q,r:aim.r}};
        if (orders.length && plannedProjectileClashes(state,{orders:[...orders,candidate]}).length) continue;
        score = value;
        best = candidate;
      }
    }
    orders.push(best);
  }
  return {orders};
}

export function trailTurn(trail: Trail, orders: TeamPlan, intent = trailIntent(trail.battle)): Trail {
  const battle = resolveRound(trail.battle, [orders, intent]);
  const charms = trailCharms(trail);
  if (finalStop(trail) && battle.winner === null) {
    const keepers = battle.units.filter(hero => hero.owner === 1 && hero.hp);
    if (keepers.length === 2) {
      const warded = keepers[(battle.round - 1) % 2];
      const prior = warded.statuses.ward;
      warded.statuses.ward = {power: Math.max(2, prior?.power ?? 0), turns: prior?.turns ?? 1};
    }
  }
  const living = battle.units.filter(hero => hero.owner === 0 && hero.hp);
  const paired = living.length === 2 && distance(living[0], living[1]) === 1;
  const firstLoss = living.length === 1 && trail.battle.units.filter(hero => hero.owner === 0 && hero.hp).length === 2;
  const clash = battle.lastResolution.some(event => event.kind === 'clash' && event.participants?.some(id => battle.units.some(hero => hero.owner === 0 && hero.id === id)));
  for (const hero of living) {
    const before = hero.hp;
    if (charms.includes('shell') && clash) hero.hp++;
    if (charms.includes('seed') && firstLoss) hero.hp += 2;
    hero.hp = Math.min(hero.hp, hero.maxHp);
    if (hero.hp > before) battle.lastResolution.push({kind:'heal', unitId:hero.id, owner:0, amount:hero.hp-before, text:hero.displayName + ' recovers from a charm.'});
    if (charms.includes('stone') && paired && !hero.statuses.ward) hero.statuses.ward = {power: 1, turns: 1};
    const high = battle.cells.some(cell => cell.height && distance(hero, cell) === 0);
    if ((charms.includes('seed') && firstLoss || charms.includes('kite') && high) && !hero.statuses.haste) hero.statuses.haste = {power: 1, turns: 1};
    if (charms.includes('coal') && living.some(ally => ally !== hero && ally.guard)) hero.flux = Math.min(hero.maxFlux, hero.flux + 2);
  }
  return {...trail, battle};
}

export function restoreTrail(input: unknown): Trail {
  const run = input as Trail;
  if (run?.version !== 1 || typeof run.seed !== 'string' || !validSeed(run.seed) ||
      !Array.isArray(run.path) || run.path.length >= STOPS.length || !run.path.every(side => side === 0 || side === 1) ||
      !Array.isArray(run.pair) || run.pair.length !== 2 || new Set(run.pair).size !== 2 || !run.pair.every(id => CHAMPIONS.some(hero => hero.id === id))) throw new Error('Invalid trail.');
  const battle = restoreSimState(run.battle);
  const route = trailChoices(run.seed, run.pair, run.path.length)[run.path.at(-1) ?? 0];
  const oldMap = duelMapId(run.seed + '-' + (run.path.length ? (run.path.length - 1)*2 + run.path.at(-1)! + 1 : 0));
  if ((battle.mapId !== route.mapId && battle.mapId !== oldMap) || battle.units.some((unit, i) => unit.championId !== [...run.pair, ...route.enemies][i] || unit.owner !== Math.floor(i / 2))) throw new Error('Wrong encounter.');
  return {version:1, path:run.path, seed:run.seed, pair:run.pair, battle};
}
