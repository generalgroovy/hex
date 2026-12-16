import assert from 'node:assert/strict';
import test from 'node:test';
import {arenaStarts, duelMapId, generateArena} from '../lib/arena-v17.ts';
import {castSight, chooseAIPlan, createSimGame, endgameForecast, getCell, legalCasts, legalMoves, resolveRound, restoreSimState, type SimCell, type SimState} from '../lib/tactics-v18.ts';
import {createSoloDuel, duelImpactReaction, duelPointKey, duelRecap, DUEL_STARTERS} from '../lib/quick-duel.ts';
import type {Point} from '../lib/game.ts';

const origin = {q: 0, r: 0};
const steps = [{q: 1, r: 0}, {q: 0, r: 1}, {q: 1, r: -1}];
const locate = (state: SimState, point: Point) => getCell(state, point.q, point.r);

test('the duel has three reproducible, mirrored layouts and two immediate approaches per side', () => {
  const layouts = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const mapId = duelMapId('WALK-' + i);
    const cells = generateArena(mapId);
    const mirrored = new Map(cells.map(cell => [duelPointKey(cell), cell]));
    const starts = arenaStarts(mapId);
    assert.equal(cells.length, 91);
    assert.deepEqual(starts.map(company => company.length), [2, 2]);
    assert.equal(cells.filter(cell => cell.well).length, 1);
    for (const cell of cells) {
      const other = mirrored.get(duelPointKey({q: -cell.q, r: -cell.r}))!;
      assert.equal(other.biome, cell.biome);
      assert.equal(other.height, cell.height);
    }
    const state = createSoloDuel(DUEL_STARTERS, 'WALK-' + i);
    for (const unit of state.units) {
      assert.equal(locate(state, unit)?.biome, 'plain');
      assert.ok(legalMoves(state, unit.id).length >= 12);
    }
    const reached = new Set([duelPointKey(origin)]);
    const queue: Point[] = [origin];
    for (const from of queue) for (const step of steps) for (const side of [-1, 1]) {
      const to = {q: from.q + side * step.q, r: from.r + side * step.r};
      const cell = locate(state, to), key = duelPointKey(to);
      if (cell && cell.biome !== 'ruins' && !reached.has(key)) {reached.add(key);queue.push(to)}
    }
    assert.equal(reached.size, cells.filter(cell => cell.biome !== 'ruins').length);
    layouts.add(JSON.stringify(cells));
  }
  assert.equal(layouts.size, 3);
  assert.equal(endgameForecast(createSoloDuel(DUEL_STARTERS)).finalRound, 11);
});

test('the native aim and its explanation agree on a wall, a ridge, and an open downhill shot', () => {
  const state = createSoloDuel(DUEL_STARTERS);
  const fighter = state.units[0];
  for (const kind of ['height', 'wall'] as const) {
    let fixture: {from: SimCell; between: SimCell; to: SimCell} | undefined;
    for (const between of state.cells) for (const step of steps) {
      if (fixture || (kind === 'height' ? between.height !== 1 : between.biome !== 'ruins')) continue;
      const from = locate(state, {q: between.q - step.q, r: between.r - step.r});
      const to = locate(state, {q: between.q + step.q, r: between.r + step.r});
      if (from?.biome === 'plain' && to?.biome === 'plain') fixture = {from, between, to};
    }
    assert.ok(fixture, 'The authored map has a visible ' + kind + ' example');
    const {from, between, to} = fixture;
    assert.deepEqual(castSight(state, from, to), {clear: false, blockers: [{cell: between, reason: kind}]});
    const legal = () => legalCasts(state, fighter.id, from, 'water_jet').some(point => duelPointKey(point) === duelPointKey(to));
    assert.equal(legal(), false);
    from.height = 1;
    assert.equal(castSight(state, from, to).clear, kind === 'height');
    assert.equal(legal(), kind === 'height');
    from.height = 0;
  }
});

test('duel projectiles really collide and survive replay restore; shared aim resolves as an impact', () => {
  const state = createSimGame({seed: duelMapId('BROOK'), rosters: [['oh_tipi', 'treevor_mason'], ['steezo', 'red_baron']]});
  const water = state.units.find(unit => unit.championId === 'oh_tipi')!;
  const fire = state.units.find(unit => unit.championId === 'steezo')!;
  Object.assign(water, {q: -2, r: 0});
  Object.assign(fire, {q: 2, r: 0});
  const volley = (waterAim: Point, fireAim: Point) => resolveRound(state, [
    {orders: [{unitId: water.id, cast: waterAim, spellId: 'water_jet'}]},
    {orders: [{unitId: fire.id, cast: fireAim, spellId: 'ember'}]},
  ]);
  const contact = volley({q: 1, r: 0}, {q: -1, r: 0});
  assert.equal(contact.lastResolution.filter(event => event.kind === 'clash').length, 1);
  assert.equal(locate(contact, origin)?.terrain, 'steam');
  assert.ok(duelRecap(contact)[0].includes('made Steam'));
  assert.deepEqual(restoreSimState(contact), contact);
  const shared = volley(origin, origin);
  assert.equal(shared.lastResolution.some(event => event.kind === 'clash'), false);
  assert.equal(locate(shared, origin)?.terrain, 'steam');
  assert.equal(duelImpactReaction(shared)?.field.name, 'Steam');
  assert.deepEqual(duelImpactReaction(shared)?.point, origin);
  assert.equal(duelRecap(shared).filter(line => line === 'Steam formed.').length, 1);
  assert.deepEqual(restoreSimState(shared), shared);
});

test('both AI sides can finish a duel by elimination on every authored layout', () => {
  const seeds = ['BROOK', 'OAK', 'WALK-9'];
  assert.equal(new Set(seeds.map(seed => JSON.stringify(generateArena(duelMapId(seed))))).size, 3);
  for (const seed of seeds) {
    let state = createSoloDuel(DUEL_STARTERS, seed);
    for (let i = 0; i < 11 && state.winner === null; i++) {
      state = resolveRound(state, [chooseAIPlan(state, 0), chooseAIPlan(state, 1)]);
    }
    assert.notEqual(state.winner, null, seed);
    assert.ok(state.round <= 11);
    assert.deepEqual(restoreSimState(state), state);
  }
});
