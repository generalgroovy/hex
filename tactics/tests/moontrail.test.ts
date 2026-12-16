import test from 'node:test';
import assert from 'node:assert/strict';
import {campHealth, CHARMS, restoreTrail, startTrail, takeTrail, trailCharms, trailChoices, trailFinished, trailIntent, trailTurn} from '../lib/moontrail.ts';
import {CHAMPIONS, isCellSolid, legalMoves, plannedProjectileClashes, validatePlan} from '../lib/tactics-v18.ts';

const pair = ['oh_tipi','steezo'];

test('the eight forks offer distinct charms and enemy pairs without either traveller', () => {
  const options = [1,2,3,4].flatMap(depth => trailChoices('RIVER',pair,depth));
  assert.deepEqual(options,[1,2,3,4].flatMap(depth => trailChoices('RIVER',pair,depth)));
  assert.equal(new Set(options.map(option => option.charm)).size, Object.keys(CHARMS).length);
  assert.equal(new Set([...pair,...options.flatMap(option => option.enemies)]).size,18);
  assert.notDeepEqual(options, [1,2,3,4].flatMap(depth => trailChoices('FERN',pair,depth)));
  assert.throws(() => startTrail('bad seed',pair));
  assert.throws(() => startTrail('RIVER',[pair[0],pair[0]]));
});

test('each champion can start and play through announced legal intents, including a save round-trip', () => {
  for (let i=0; i<CHAMPIONS.length; i+=2) {
    const run = startTrail('TEST'+i,[CHAMPIONS[i].id,CHAMPIONS[i+1].id]);
    const intent = trailIntent(run.battle);
    validatePlan(run.battle,1,intent);
    assert.equal(plannedProjectileClashes(run.battle,intent).length,0);
    assert.deepEqual(intent,trailIntent(run.battle));
    const result = trailTurn(run,trailIntent(run.battle,0),intent);
    assert.deepEqual(result,trailTurn(run,trailIntent(run.battle,0)));
    assert.deepEqual(restoreTrail(JSON.parse(JSON.stringify(result))),result);
    assert.equal(run.battle.round,1);
    assert.throws(() => takeTrail(run,0));
    assert.throws(() => restoreTrail({...run,seed:'NEW'}));
  }
});

test('a win allows one fork, restores a fallen ally, applies boons and ends at the keep', () => {
  let run = startTrail('MOON',pair);
  const layouts = new Set<string>();
  for (let depth=0;depth<5;depth++) {
    layouts.add(run.battle.cells.map(cell=>cell.biome).join(','));
    for (const unit of run.battle.units) {
      assert.equal(isCellSolid(run.battle.cells.find(c=>c.q===unit.q && c.r===unit.r)!),false);
      assert.ok(legalMoves(run.battle,unit.id).length>5);
    }
    const foes = run.battle.units.filter(unit=>unit.owner===1);
    assert.ok(foes.every(unit=>unit.hp===4+depth));
    if(depth===4) {
      assert.equal(foes[0].statuses.ward?.power,2);
      assert.equal(foes[1].statuses.ward,undefined);
      const next = trailTurn(run,{orders:[]},{orders:[]});
      assert.equal(next.battle.units[2].statuses.ward,undefined);
      assert.equal(next.battle.units[3].statuses.ward?.power,2);
    }
    run.battle.winner=0;
    run.battle.units[0].hp=0;
    assert.equal(trailFinished(run), depth===4);
    if(depth===4) break;
    const choices=trailChoices(run.seed,pair,depth+1);
    const pick=choices[0].charm==='tea'?0:1;
    run=takeTrail(run,pick);
    const charms=trailCharms(run);
    assert.equal(charms.length,depth+1);
    assert.equal(run.battle.units[0].hp,campHealth(0,charms));
    assert.equal(run.battle.units[1].hp,8);
    assert.deepEqual(restoreTrail(run),run);
    assert.throws(()=>takeTrail(run,pick));
  }
  assert.equal(layouts.size,5);
  assert.throws(()=>takeTrail(run,0));
});

test('an announced attack can be dodged and a wipe ends the trail', () => {
  const run = startTrail('DUSK',pair);
  const stayed = trailTurn(run,{orders:[]});
  const moved = trailTurn(run,{orders:[
    {unitId:run.battle.units[0].id,move:{q:-1,r:0},guard:true},
    {unitId:run.battle.units[1].id,move:{q:0,r:-1},guard:true}
  ]});
  assert.ok(moved.battle.units[0].hp + moved.battle.units[1].hp > stayed.battle.units[0].hp + stayed.battle.units[1].hp);
  let loss=run;
  for (let i=0;i<11 && loss.battle.winner===null;i++) loss=trailTurn(loss,{orders:[]});
  assert.ok(trailFinished(loss));
  assert.throws(()=>takeTrail(loss,1));
});
