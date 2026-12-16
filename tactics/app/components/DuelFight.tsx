'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import ChampionFrames from './ChampionFrames';
import DuelBoard, {DUEL_PLAYBACK_SPEED, type DuelAim} from './DuelBoard';
import ElementIcon from './ElementIcon';
import useBattlePlayback from './useBattlePlaybackV44';
import useBattlePresentation from './useBattlePresentationV44';
import {battleSpell, castAvailability, castSight, endgameForecast, getCell, legalCasts, legalMoves, movementBudget, movementEffort, movementPath, plannedProjectileClashes, previewField, spellArea, spellRange, STATUS_DEFINITIONS, type Order, type Seat, type SimCell, type SimState, type SimUnit, type TeamPlan} from '../../lib/tactics-v18';
import {getSignature, getSpell} from '../../lib/spells-v16';
import {spellEffectLabel} from '../../lib/battle-guidance-v16';
import {duelPointKey, duelRecap, duelTerrainName, duelTerrainNote} from '../../lib/quick-duel';
import {distance, type Point} from '../../lib/game';
import {presentArena} from '../../lib/skirmish-client-v18';
import {spellProfileLabel} from '../../lib/spell-profile-v42';
import type {ResolutionPhase} from '../../lib/feedback-v16';
import {CHARMS, trailTurn, type Trail, type Charm} from '../../lib/moontrail';
import {formatTile} from '../../lib/board-labels-v17';

type Action = 'move' | 'choose' | {spellId: string};
type Props = {
  state: SimState; matchId: string; seat: Seat; online: boolean; locked: boolean;
  busy: boolean; rematchReady: boolean; onCommit: (plan: TeamPlan) => void;
  onRematch: () => void; onLeave: () => void; notice: string;
  expedition?: {trail:Trail; intent: TeamPlan; label:string; seed:string; charms:Charm[]; finished:boolean};
};
const PHASE_LABEL: Record<ResolutionPhase, string> = {move: 'Moving', cast: 'Casting', impact: 'Impact', settle: 'Results'};
const point = ({q, r}: Point): Point => ({q, r});
const empty = new Set<string>();
const name = (unit: SimUnit) => unit.displayName ?? unit.championId;
const armed = (order?: Order) => !!(order?.cast || order?.guard);

function FighterRow({unit, current, summary, onChoose, after}: {unit: SimUnit; current: boolean; summary?: string; onChoose: () => void; after?:number}) {
  const statuses = STATUS_DEFINITIONS.filter(status => unit.statuses[status.id]);
  return <button type="button" className="qd-fighter-row" aria-pressed={current} onClick={onChoose}>
    <ChampionFrames id={unit.championId} size={43} paused/>
    <span className="qd-fighter-detail">
      <strong>{name(unit)}</strong>
      <small>{unit.hp ? <>{unit.hp}{after !== undefined && after !== unit.hp && <b className="mt-forecast" data-loss={after<unit.hp}> → {after}</b>} HP · {unit.flux} Flux</> : 'Defeated'}{unit.hp > 0 && summary && <> · {summary}</>}</small>
      {!!statuses.length && <span className="qd-status-list">{statuses.map(status => <span key={status.id} title={status.description}>{status.name} {unit.statuses[status.id]!.turns}</span>)}</span>}
    </span>
  </button>;
}

export default function DuelFight({state, matchId, seat, online, locked, busy, rematchReady, onCommit, onRematch, onLeave, notice, expedition}: Props) {
  const roundKey = matchId + '/' + state.round;
  const [draft, setDraft] = useState<{key: string; orders: Order[]}>({key: '', orders: []});
  const [selection, setSelection] = useState<{key: string; id: string | null; action: Action}>({key: '', id: null, action: 'move'});
  const [hovered, setHovered] = useState<Point | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [aimMessage, setAimMessage] = useState('');
  const [phase, setPhase] = useState<ResolutionPhase | null>(null);
  const [review, setReview] = useState<{previous: SimState | null; key: number}>({previous: null, key: 0});
  const observed = useRef({state, matchId});
  const {audio, sound, audioReady, toggleSound, instant} = useBattlePresentation();
  const {clock, startReplay} = useBattlePlayback({audio, sound: sound && audioReady, onPhase: setPhase, onComplete: () => setPhase(null)});

  useEffect(() => {window.scrollTo(0, 0)}, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const prior = observed.current;
      observed.current = {state, matchId};
      if (prior.matchId !== matchId) {
        clock.stop();
        setPhase(null);
        setReview({previous: null, key: 0});
        return;
      }
      if (prior.state.version === state.version || !state.lastResolution.length) return;
      setReview(current => ({previous: prior.state.version + 1 === state.version ? prior.state : null, key: current.key + 1}));
      setAimMessage('');
      setHovered(null);
      setInspectId(null);
      if (!instant) {
        clock.setSpeed(DUEL_PLAYBACK_SPEED);
        startReplay(presentArena(state, seat).lastResolution);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [state, matchId, clock, startReplay, seat, instant]);

  const own = state.units.filter(unit => unit.owner === seat);
  const rivals = state.units.filter(unit => unit.owner !== seat);
  const orders = draft.key === roundKey ? draft.orders : [];
  const selected = own.find(unit => unit.id === selection.id && unit.hp > 0) ?? own.find(unit => unit.hp > 0);
  const action = selection.key === roundKey ? selection.action : 'move';
  const order = orders.find(entry => entry.unitId === selected?.id);
  const playing = !phase && state.winner === null && !locked && !busy;
  const projection = useMemo(() => {
    if (!playing || !expedition) return;
    const queued = draft.key === roundKey ? draft.orders : [];
    return trailTurn(expedition.trail, {orders:queued}, expedition.intent).battle;
  }, [playing,expedition,draft,roundKey]);
  const fatal = projection?.winner === 'draw' ? 'Double KO' : projection?.winner === 1 ? 'Defeat' : null;
  const projectedHP = (unit:SimUnit) => projection?.units.find(hero => hero.id === unit.id)?.hp;
  const spellId = playing && typeof action === 'object' ? action.spellId : null;
  const origin = selected && (order?.move ?? selected);
  const spell = selected && spellId ? battleSpell(state, selected.id, spellId) : undefined;
  const hoverCell = hovered ? getCell(state, hovered.q, hovered.r) : undefined;
  const moves = playing && action === 'move' && selected ? new Set(legalMoves(state, selected.id).map(duelPointKey)) : empty;
  const targets = spellId && selected && origin ? new Set(legalCasts(state, selected.id, origin, spellId).map(duelPointKey)) : empty;
  const hoveredLegal = !!hoverCell && targets.has(duelPointKey(hoverCell));
  const plannedAim = (hoveredLegal ? hoverCell : undefined) ?? order?.cast;
  const footprintSpell = spellId ?? order?.spellId;
  const area = playing && selected && origin && plannedAim && footprintSpell
    ? new Set(spellArea(state, selected.id, footprintSpell, plannedAim, origin).map(duelPointKey)) : empty;
  const landings = new Set(playing ? orders.flatMap(entry => entry.move ? [duelPointKey(entry.move)] : []) : []);
  const path = playing && action === 'move' && selected && hoverCell && moves.has(duelPointKey(hoverCell))
    ? new Set(movementPath(state, selected.id, hoverCell)?.map(duelPointKey)) : empty;
  const range = spell && selected && hoverCell && origin
    ? spellRange(selected, spell, getCell(state, origin.q, origin.r)!, hoverCell) : null;
  const inRange = !!origin && !!hoverCell && range !== null && distance(origin, hoverCell) <= range;
  const sight = inRange && !hoveredLegal && origin && hoverCell && spell?.range ? castSight(state, origin, hoverCell) : undefined;
  const blocker = sight?.blockers.some(item => item.reason === 'wall') ? 'Wall blocks the shot.' : sight?.blockers.length ? 'High ground blocks the shot.' : '';
  const aim: DuelAim | undefined = spell && origin && hoverCell && (hoveredLegal || !!blocker) ? {
    from: origin, to: hoverCell, blocked: !!blocker, blockers: new Set(sight?.blockers.map(item => duelPointKey(item.cell))),
  } : undefined;
  const intendedOrders = selected && spellId && hoverCell && hoveredLegal
    ? [...orders.filter(entry => entry.unitId !== selected.id), {unitId: selected.id, move: order?.move, cast: point(hoverCell), spellId}]
    : orders;
  const forecast = [...intendedOrders,...(expedition?.intent.orders ?? [])];
  const contact = playing && forecast.filter(entry => entry.cast).length >= 2 ? plannedProjectileClashes(state, {orders: forecast}).find(clash => intendedOrders.some(entry => clash.participants.includes(entry.unitId))) : undefined;
  const contactCell = contact ? getCell(state, contact.q, contact.r) : undefined;
  const expectedClash = contact && contactCell ? {point: contactCell, name: duelTerrainName(previewField(contactCell, contact.elements, forecast.some(entry => contact.participants.includes(entry.unitId) && entry.spellId && getSpell(entry.spellId).freeze)))} : undefined;
  const threats = new Set<string>();
  const destinations = new Map<string,number>();
  const intentLabel = (unit:SimUnit) => {
    const intent = expedition?.intent.orders.find(entry => entry.unitId === unit.id);
    if (!intent || phase) return;
    return intent.spellId && intent.cast ? getSpell(intent.spellId).name + ' → ' + formatTile(intent.cast,state.boardRadius) : 'Guard';
  };
  if (playing && expedition) for (const [i, rival] of rivals.entries()) {
    const intent = expedition.intent.orders.find(entry => entry.unitId === rival.id);
    if (!intent) continue;
    destinations.set(duelPointKey(intent.move ?? rival), i+1);
    if (rivals.some(unit => unit.id === inspectId && unit.hp > 0) && inspectId !== rival.id) continue;
    if (intent.cast && intent.spellId) {
      for (const tile of spellArea(state,rival.id,intent.spellId,intent.cast,intent.move)) threats.add(duelPointKey(tile));
    }
  }
  const survivors = own.filter(unit => unit.hp > 0);
  const encore = endgameForecast(state);
  const soon = encore.phase === 'warning' && encore.nextChangeRound === state.round + 1;
  const recap = duelRecap(state);
  const inspected = rivals.find(unit => unit.id === inspectId && unit.hp > 0);
  const previewText = blocker || (spell && hoverCell && !hoveredLegal ? inRange ? 'Choose a highlighted aim.' : 'Out of reach.' : '');
  const terrainInfo = hoverCell ? duelTerrainNote(hoverCell) : '';
  const allyRisk = spell?.harm === 'all' && hoveredLegal && own.some(unit => {
    const at = orders.find(entry => entry.unitId === unit.id)?.move ?? unit;
    return unit.hp > 0 && area.has(duelPointKey(at));
  });

  function selectFighter(id: string) {
    if (!playing || !own.some(unit => unit.id === id && unit.hp > 0)) return;
    setSelection({key: roundKey, id, action: 'move'});
    setAimMessage('');
    setHovered(null);
  }

  function setAction(next: Action) {
    if (!playing || !selected) return;
    setSelection({key: roundKey, id: selected.id, action: next});
    setAimMessage('');
    setHovered(null);
  }

  function update(next: Order | null, advance = false) {
    if (!selected) return;
    const remaining = orders.filter(entry => entry.unitId !== selected.id);
    const nextOrders = next ? [...remaining, next] : remaining;
    setDraft({key: roundKey, orders: nextOrders});
    if (advance) {
      const nextId = survivors.find(unit => unit.id !== selected.id && !armed(nextOrders.find(entry => entry.unitId === unit.id)))?.id;
      setSelection({key: roundKey, id: nextId ?? selected.id, action: nextId ? 'move' : 'choose'});
      setHovered(null);
    }
    setAimMessage('');
  }

  function chooseTile(cell: SimCell) {
    setHovered(cell);
    if (!playing || !selected || !origin) return;
    const id = duelPointKey(cell);
    if (spellId) {
      if (targets.has(id)) update({unitId: selected.id, move: order?.move, cast: point(cell), spellId}, true);
      else setAimMessage('');
      return;
    }
    if (action === 'move' && (moves.has(id) || distance(selected, cell) === 0)) {
      const move = distance(selected, cell) > 0 ? point(cell) : undefined;
      const keptCast = order?.cast && order.spellId && legalCasts(state, selected.id, move ?? selected, order.spellId).some(target => distance(target, order.cast!) === 0);
      update(keptCast ? {...order!, move} : {unitId: selected.id, move, ...(order?.guard ? {guard: true} : {})});
      setSelection({key: roundKey, id: selected.id, action: 'choose'});
      return;
    }
    const actor = state.units.find(unit => unit.hp > 0 && distance(unit, cell) === 0);
    if (actor?.owner === seat) selectFighter(actor.id);
    else if (actor) setInspectId(actor.id);
    else if (action === 'move') setAimMessage(terrainInfo || 'Pick a highlighted landing.');
  }

  function replay() {
    setReview(current => ({...current, key: current.key + 1}));
    clock.setSpeed(DUEL_PLAYBACK_SPEED);
    startReplay(presentArena(state, seat).lastResolution);
  }

  const displayedState = (phase === 'move' || phase === 'cast') && review.previous ? review.previous : state;
  const visibleActor = (unit: SimUnit) => displayedState.units.find(actor => actor.id === unit.id) ?? unit;
  const ready = survivors.filter(unit => armed(orders.find(entry => entry.unitId === unit.id))).length;
  const signature = selected ? getSignature(selected.championId) : null;
  const abilities = selected ? [...selected.loadout, ...(signature && (selected.affinities[signature.element] ?? 0) >= 3 ? [signature.id] : [])] : [];
  const winner = state.winner === null ? null : state.winner === 'draw' ? 'Draw' : state.winner === seat ? 'Victory' : 'Defeat';
  const instruction = phase ? PHASE_LABEL[phase] : winner ?? (locked ? 'Waiting for your friend' : spell ? 'Aim at a highlighted hex' : action === 'move' ? 'Choose a landing or cast from here' : 'Choose a spell or Guard');
  const travelCost = hoverCell && path.size && selected ? movementEffort(state, selected.id, hoverCell) : null;
  return <main className={'qd-shell qd-match' + (expedition ? ' mt-battle' : '')} data-depth={expedition?.trail.path.length}>
    <header className="qd-head">
      <button type="button" className="qd-back" onClick={onLeave}>‹ Menu</button>
      <div className="qd-turn" role="status"><strong>Round {phase ? review.previous?.round ?? Math.max(1, state.round - (winner ? 0 : 1)) : state.round}</strong><span>{expedition?.label ?? (online ? 'Friend duel' : 'Solo duel')}</span></div>
      <button type="button" className="qd-button qd-small" aria-pressed={sound} onClick={() => void toggleSound()}>{sound ? 'Sound on' : 'Sound off'}</button>
    </header>
    <div className="qd-stage">
      <aside className="qd-side qd-orders" aria-label="Your champions and actions">
        <h2>Your pair</h2>
        <div className="qd-team">{own.map(unit => {
          const queued = orders.find(entry => entry.unitId === unit.id);
          return <FighterRow key={unit.id} unit={visibleActor(unit)} after={projectedHP(unit)} current={unit.id === selected?.id && !phase} summary={queued?.spellId ? getSpell(queued.spellId).name : queued?.guard ? 'Guarding' : queued?.move ? 'Moving' : undefined} onChoose={() => selectFighter(unit.id)}/>;
        })}</div>
        {selected && !winner && <div className="qd-command">
          <div className="qd-pair-buttons">
            <button type="button" className="qd-button" disabled={!playing} aria-pressed={action === 'move'} onClick={() => setAction('move')}>Move {movementBudget(selected, state)}</button>
            <button type="button" className="qd-button" disabled={!playing} aria-pressed={!!order?.guard} title="Reduce incoming damage and force. Recover extra Flux." onClick={() => update({unitId: selected.id, move: order?.move, guard: true}, true)}>Guard</button>
          </div>
          <div className="qd-spells">{abilities.map(id => {
            const cast = battleSpell(state, selected.id, id), access = castAvailability(state, selected.id, id);
            return <button type="button" key={id} className="qd-spell" data-element={cast.element} aria-pressed={spellId === id} disabled={!playing || !access.available} title={access.reason ?? spellEffectLabel(cast)} onClick={() => setAction({spellId: id})}>
              <ElementIcon spell={cast} size={22}/><span><strong>{cast.name}</strong><small>{access.available ? `${access.cost} Flux${cast.range ? ' · ' + cast.range + ' reach' : ' · self'}` : access.reason}</small></span>
            </button>;
          })}</div>
          <div className="qd-command-end">
            <button type="button" className="qd-button qd-primary" disabled={!playing} data-fatal={!!fatal} onClick={() => onCommit({orders})}>
              {locked ? 'Orders locked' : 'Lock orders'}
              {fatal ? <small role="status">{fatal} · Run ends</small> : playing && ready < survivors.length && <small>{survivors.length - ready} will Guard</small>}
            </button>
            {order && playing && <button type="button" className="qd-button qd-small" onClick={() => {update(null);setAction('move')}}>Clear</button>}
          </div>
        </div>}
      </aside>
      <section className="qd-field" aria-label="Duel">
        <div className="qd-field-bar"><strong aria-live="polite">{instruction}</strong>{phase ? <button className="qd-button qd-small" type="button" onClick={clock.finish}>Skip</button> : state.lastResolution.length > 0 && !instant ? <button className="qd-button qd-small" type="button" onClick={replay}>Replay</button> : null}</div>
        <DuelBoard state={state} previous={review.previous} seat={seat} selected={selected?.id ?? null} phase={phase} clock={clock} playbackKey={review.key} moves={moves} targets={targets} area={area} landings={landings} path={path} aim={aim} aimCentre={playing ? plannedAim : undefined} expectedClash={expectedClash} dangerRadius={encore.damage ? encore.safeRadius : undefined} warningRadius={soon ? encore.nextSafeRadius : undefined} threats={threats} destinations={destinations} onHover={setHovered} onTile={chooseTile}/>
        <div className="qd-readout">
          {notice || aimMessage ? <p role="status">{notice || aimMessage}</p>
            : previewText ? <p>{previewText}</p>
            : expectedClash ? <p><strong>{expectedClash.name}?</strong> Shots can meet here if both landings hold.</p>
            : spell ? <p>{spellEffectLabel(spell)}{spellProfileLabel(spell) && ' · ' + spellProfileLabel(spell)}{allyRisk ? '. Ally in the area.' : ''}</p>
            : hoverCell && !phase ? <p><strong>{duelTerrainName(hoverCell)}</strong>{travelCost !== null ? ' · ' + travelCost + ' movement' : ''}{terrainInfo ? ' — ' + terrainInfo : ''}</p>
            : !phase && recap.length ? <p>{recap.join(' ')}</p> : <p><span aria-hidden="true">▲</span> High ground <span aria-hidden="true">▦</span> Wall <span aria-hidden="true">✦</span> Spring</p>}
        </div>
        {winner && !phase && <div className="qd-result" role="status"><strong>{winner}</strong><button className="qd-button qd-primary" disabled={busy || rematchReady} onClick={onRematch}>{expedition ? expedition.finished ? 'Run results' : 'Choose path' : rematchReady ? 'Waiting for rematch' : 'Rematch'}</button></div>}
      </section>
      <aside className="qd-side qd-opposition" aria-label="Rivals and terrain">
        <h2>Rivals</h2>
        <div className="qd-team">{rivals.map(unit => <FighterRow key={unit.id} unit={visibleActor(unit)} after={projectedHP(unit)} current={inspectId === unit.id} summary={intentLabel(unit)} onChoose={() => setInspectId(inspectId === unit.id ? null : unit.id)}/>)}</div>
        {expedition && playing && <div className="mt-key"><p><i/> {inspected ? 'Selected attack' : 'Enemy attacks'}</p><p><b>1</b> Planned landing</p>{projection && <p>→ HP if locked</p>}</div>}
        {inspected && <div className="qd-inspection">
          <strong>{name(inspected)}</strong><p>{movementBudget(inspected, state)} movement</p>
          <ul>{[...inspected.loadout, ...((inspected.affinities[getSignature(inspected.championId).element] ?? 0) >= 3 ? [getSignature(inspected.championId).id] : [])].map(id => <li key={id}>{getSpell(id).name}</li>)}</ul>
        </div>}
        {encore.damage > 0 && <p className="qd-pressure">Outside the ring takes {encore.damage} damage after spells.</p>}
        {soon && <p className="qd-pressure">Outer ground closes next round.</p>}
        {expedition?.trail.path.length === 4 && rivals.every(hero=>hero.hp) && <p className="qd-pressure">2 Ward switches keepers each turn.</p>}
        {expedition && <div className="mt-charms">{expedition.charms.map(id => <details key={id}><summary><ElementIcon element={CHARMS[id].element} size={16}/>{CHARMS[id].name}</summary>{CHARMS[id].text}</details>)}<small>Seed · {expedition.seed}</small></div>}
        <details className="qd-help"><summary>How to play</summary><p>Pick a fighter, choose a landing, then aim a spell or Guard. Lock orders when ready.</p><p>Everyone moves first. Spells fly together and can mix in the air or on the ground.</p><p>Walls block shots through them. Hills block shots between lower hexes and extend downhill reach.</p></details>
      </aside>
    </div>
  </main>;
}
