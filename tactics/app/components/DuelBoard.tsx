'use client';

import {memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent} from 'react';
import ChampionFrames from './ChampionFrames';
import ElementIcon from './ElementIcon';
import {battleSpell, fieldCombination, getCell, isCellSolid, movementPath, type Seat, type SimCell, type SimState} from '../../lib/tactics-v18';
import {duelImpactReaction, duelPointKey, duelTerrainName} from '../../lib/quick-duel';
import {distance, type Point} from '../../lib/game';
import {combinationFor} from '../../lib/combinations-v16';
import {ELEMENT_PALETTES} from '../../lib/element-presentation';
import {formatTile} from '../../lib/board-labels-v17';
import {isTravellingProjectile} from '../../lib/projectile-interception-v20';
import {CAST_ANTICIPATION_MS, PHASE_MS, projectileMeetingMs, type ResolutionPhase} from '../../lib/feedback-v16';
import type {PlaybackClockV44} from '../../lib/playback-clock-v44';
import type {FrameAction} from '../../lib/character-animation';

const Sprite = memo(ChampionFrames);
const ROW = .84;
const RISE = .17;
export const DUEL_PLAYBACK_SPEED = 2;
const START_FLIGHT = PHASE_MS.cast + CAST_ANTICIPATION_MS;
const DIRECTIONS: Record<string, Point> = {
  ArrowRight: {q: 1, r: 0}, ArrowLeft: {q: -1, r: 0},
  ArrowUp: {q: 0, r: -1}, ArrowDown: {q: 0, r: 1},
  q: {q: 1, r: -1}, e: {q: -1, r: 1},
};
type MapPoint = Point & {height?: number};
export type DuelAim = {from: Point; to: Point; blocked: boolean; blockers: ReadonlySet<string>};
type Props = {
  state: SimState; previous: SimState | null; seat: Seat; selected: string | null;
  phase: ResolutionPhase | null; clock: PlaybackClockV44; playbackKey: number;
  moves: ReadonlySet<string>; targets: ReadonlySet<string>; area: ReadonlySet<string>;
  landings: ReadonlySet<string>; path: ReadonlySet<string>;
  aim?: DuelAim; aimCentre?: Point; expectedClash?: {point: Point; name: string};
  dangerRadius?: number; warningRadius?: number;
  threats: ReadonlySet<string>; destinations: ReadonlyMap<string,number>;
  onHover: (point: Point | null) => void; onTile: (cell: SimCell) => void;
};

function project(radius: number, point: MapPoint) {
  return {x: (point.q + point.r / 2 + radius + 1.05) * 100 / (2 * radius + 2.1), y: (point.r * ROW + radius * ROW + 1.1 - (point.height ?? 0) * RISE) * 100 / (2 * radius * ROW + 2.2)};
}
function place(radius: number, point: MapPoint): CSSProperties {
  const {x, y} = project(radius, point);
  return {left: x + '%', top: y + '%'};
}
const ratio = (at: number, from: number, to: number) => Math.max(0, Math.min(1, (at - from) / (to - from)));
function between(from: MapPoint, to: MapPoint, progress: number): MapPoint {
  return {q: from.q + (to.q - from.q) * progress, r: from.r + (to.r - from.r) * progress, height: (from.height ?? 0) + ((to.height ?? 0) - (from.height ?? 0)) * progress};
}
function along(path: MapPoint[], progress: number) {
  const edge = Math.min(path.length - 2, Math.floor(progress * (path.length - 1)));
  return between(path[edge], path[edge + 1], progress * (path.length - 1) - edge);
}
function faced(from: Point, to: Point) {
  const x = to.q - from.q + (to.r - from.r) / 2;
  const y = (to.r - from.r) * ROW;
  return (Math.round(Math.atan2(x, -y) * 4 / Math.PI) + 8) % 8;
}

function useTime(clock: PlaybackClockV44, active: boolean) {
  const [time, setTime] = useState(() => clock.read().elapsed);
  useEffect(() => {
    if (active) return clock.subscribeFrame(setTime);
  }, [clock, active]);
  return active ? time : 0;
}

function DuelPieces({state, previous, seat, selected, phase, clock, playbackKey, spriteSize}: Pick<Props, 'state' | 'previous' | 'seat' | 'selected' | 'phase' | 'clock' | 'playbackKey'> & {spriteSize: number}) {
  const time = useTime(clock, phase !== null);
  const items = useMemo(() => {
    const cell = (at: Point): MapPoint => ({...at, height: getCell(state, at.q, at.r)?.height});
    const actors = state.units.map(unit => {
      const events = state.lastResolution.filter(event => event.unitId === unit.id);
      const move = events.find(event => event.kind === 'move');
      const pushes = events.filter(event => event.kind === 'push' && event.from && event.to);
      const cast = events.find(event => event.kind === 'cast');
      const landing = pushes[0]?.from ?? move?.to ?? unit;
      const start = move?.from ?? previous?.units.find(actor => actor.id === unit.id) ?? landing;
      const path = move?.to && previous ? movementPath(previous, unit.id, move.to) : null;
      const route = path?.length ? [cell(start), ...path.filter(step => distance(start, step) > 0).map(cell)] : [cell(start), cell(landing)];
      if (route.length < 2) route.push(cell(landing));
      const force = [cell(landing), ...pushes.map(push => cell(push.to!))];
      return {unit, start, landing: cell(landing), route, force, casts: cast, moved: !!move, damaged: events.some(event => event.kind === 'damage' && event.amount), falls: events.some(event => event.kind === 'defeat'), hp: previous?.units.find(actor => actor.id === unit.id)?.hp ?? unit.hp};
    });
    const shots = actors.flatMap(actor => {
      const cast = actor.casts;
      if (!cast?.from || !cast.to || !cast.spellId) return [];
      const spell = battleSpell(state, actor.unit.id, cast.spellId);
      const friendly = actors.some(other => (other.unit.hp > 0 || other.falls) && other.unit.owner === actor.unit.owner && distance(other.landing, cast.to!) === 0);
      const flies = isTravellingProjectile(spell, cast.from, cast.to, friendly);
      const contact = state.lastResolution.find(event => event.kind === 'clash' && event.participants?.includes(actor.unit.id));
      return [{id: actor.unit.id, spell, from: cell(cast.from), to: cell(cast.to), flies, intercepted: contact?.flightFraction ?? null}];
    });
    const clashes = state.lastResolution.flatMap((event, index) => {
      if (event.kind !== 'clash' || !event.meeting || event.flightFraction === undefined) return [];
      const tile = event.q !== undefined && event.r !== undefined ? getCell(state, event.q, event.r) : null;
      return [{index, at: {...event.meeting, height: tile?.height}, field: combinationFor(event.elements ?? []), ms: projectileMeetingMs(event.flightFraction)}];
    });
    const reaction = duelImpactReaction(state);
    return {actors, shots, clashes, reaction: reaction && {...reaction, point: cell(reaction.point)}};
  }, [state, previous]);
  const radius = state.boardRadius;
  const flight = ratio(time, START_FLIGHT, PHASE_MS.impact);

  return <>
    <div className="qd-actors" aria-hidden="true">
      {items.actors.map(({unit, start, landing, route, force, casts, moved, damaged, falls, hp}) => {
        if (!unit.hp && !(falls && phase)) return null;
        const moving = phase === 'move' && moved;
        const hits = phase === 'impact' && damaged;
        const defeat = phase === 'settle' && falls;
        const action: FrameAction = moving ? 'walk' : phase === 'cast' && casts ? 'cast' : hits ? 'hit' : defeat ? 'defeat' : 'idle';
        const at = phase === 'move' ? along(route, ratio(time, 80, PHASE_MS.cast - 120))
          : phase === 'cast' ? landing
          : phase === 'impact' && force.length > 1 ? along(force, ratio(time, PHASE_MS.impact + 90, PHASE_MS.settle - 120))
          : {...unit, height: getCell(state, unit.q, unit.r)?.height};
        const facing = phase === 'cast' && casts?.to ? faced(landing, casts.to) : moving ? faced(start, landing) : unit.owner === 0 ? 2 : 6;
        const shownHp = phase === 'move' || phase === 'cast' ? hp : unit.hp;
        return <span key={unit.id} className="qd-actor" data-team={unit.owner === seat ? 'ally' : 'rival'} data-selected={unit.id === selected && !phase} style={{...place(radius, at), zIndex: Math.round(20 + at.r * 2)}}>
          <span className="qd-actor-ring"/>
          <span className="qd-actor-sprite"><Sprite key={phase ? playbackKey + ':' + action : 'idle'} id={unit.championId} action={action} facing={facing} size={spriteSize} releaseMs={CAST_ANTICIPATION_MS / DUEL_PLAYBACK_SPEED}/></span>
          {!defeat && <span className="qd-actor-health"><i style={{width: shownHp / unit.maxHp * 100 + '%'}}/></span>}
        </span>;
      })}
    </div>
    {phase && <div className="qd-effects" aria-hidden="true">
      {phase === 'cast' && time >= START_FLIGHT && items.shots.filter(shot => shot.flies && (shot.intercepted === null || flight < shot.intercepted)).map(shot => {
        const at = between(shot.from, shot.to, flight);
        const angle = Math.atan2((shot.to.r - shot.from.r) * ROW, shot.to.q - shot.from.q + (shot.to.r - shot.from.r) / 2);
        const style = {...place(radius, at), '--energy': ELEMENT_PALETTES[shot.spell.element].bright, '--travel-angle': angle + 'rad'} as CSSProperties;
        return <span className="qd-shot" key={shot.id} style={style}><i/><ElementIcon spell={shot.spell} size={26}/></span>;
      })}
      {items.clashes.filter(clash => time >= clash.ms && time < clash.ms + 1450).map(clash => <span key={clash.index} className="qd-clash" style={{...place(radius, clash.at), '--energy': clash.field?.color ?? '#f5edca'} as CSSProperties}><i/><b>{clash.field?.name ?? 'Clash'}</b></span>)}
      {phase === 'impact' && items.shots.filter(shot => shot.intercepted === null).map(shot => <span key={shot.id} className="qd-impact" style={{...place(radius, shot.to), '--energy': ELEMENT_PALETTES[shot.spell.element].bright} as CSSProperties}/>)}
      {(phase === 'impact' || phase === 'settle') && time < PHASE_MS.impact + 1250 && items.reaction && <span className="qd-clash" style={{...place(radius, items.reaction.point), '--energy': items.reaction.field.color} as CSSProperties}><i/><b>{items.reaction.field.name}</b></span>}
      {phase === 'settle' && items.actors.map(({unit, hp}) => {
        const delta = unit.hp - hp;
        return delta ? <span key={unit.id} className="qd-delta" data-heal={delta > 0} style={place(radius, {...unit, height: getCell(state, unit.q, unit.r)?.height})}>{delta > 0 ? '+' : '−'}{Math.abs(delta)}</span> : null;
      })}
    </div>}
  </>;
}

export default function DuelBoard(props: Props) {
  const {state, previous, phase, moves, targets, area, landings, path, aim, aimCentre, expectedClash, dangerRadius, warningRadius, onHover, onTile} = props;
  const board = useRef<HTMLDivElement>(null);
  const [focusCell, setFocusCell] = useState('0,0');
  const [spriteSize, setSpriteSize] = useState(75);
  const radius = state.boardRadius, width = 2 * radius + 2.1, height = 2 * radius * ROW + 2.2;
  const visible = previous && (phase === 'move' || phase === 'cast') ? previous : state;
  useEffect(() => {
    const element = board.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSpriteSize(Math.round(entry.contentRect.width / width * 1.82)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  function navigate(event: KeyboardEvent<HTMLButtonElement>, cell: SimCell) {
    const direction = DIRECTIONS[event.key];
    if (!direction && event.key !== 'Home') return;
    event.preventDefault();
    const next = event.key === 'Home' ? '0,0' : duelPointKey({q: cell.q + direction.q, r: cell.r + direction.r});
    board.current?.querySelector<HTMLButtonElement>('[data-hex="' + next + '"]')?.focus({preventScroll: true});
  }
  let aimStyle: CSSProperties | undefined;
  if (aim) {
    const a = project(radius, {...aim.from, height: getCell(state, aim.from.q, aim.from.r)?.height});
    const b = project(radius, {...aim.to, height: getCell(state, aim.to.q, aim.to.r)?.height});
    const x = b.x - a.x, y = (b.y - a.y) * height / width;
    aimStyle = {left: a.x + '%', top: a.y + '%', width: Math.hypot(x, y) + '%', transform: 'rotate(' + Math.atan2(y, x) + 'rad)'};
  }
  return <div className="qd-board" ref={board} role="group" aria-label="Battlefield. Use arrows to explore, Q and E for diagonals." style={{aspectRatio: width + ' / ' + height, '--tile-w': 100 / width + '%', '--tile-h': 100 * (ROW / .75) / height + '%'} as CSSProperties} onPointerLeave={() => onHover(null)}>
    <div className="qd-tiles">
      {[...visible.cells].sort((a, b) => a.r - b.r || a.q - b.q).map(cell => {
        const id = duelPointKey(cell), field = fieldCombination(cell), solid = isCellSolid(cell), range = distance(cell, {q: 0, r: 0});
        const actor = !phase ? state.units.find(unit => unit.hp > 0 && distance(unit, cell) === 0) : undefined;
        const label = [formatTile(cell, radius), duelTerrainName(cell), cell.height ? 'raised' : '', actor?.displayName, moves.has(id) ? 'can move' : '', targets.has(id) ? 'can aim' : '', props.threats.has(id) ? 'enemy attack' : '', props.destinations.has(id) ? 'rival landing '+props.destinations.get(id) : ''].filter(Boolean).join(', ');
        const position = place(radius, cell);
        const flags = {biome: cell.biome, solid, field: field?.id, raised: cell.height === 1, ice: !!cell.ice, move: moves.has(id), target: targets.has(id), area: area.has(id), path: path.has(id), landing: landings.has(id), centre: !!aimCentre && distance(aimCentre, cell) === 0, blocked: aim?.blockers.has(id), danger: dangerRadius !== undefined && range > dangerRadius ? 'now' : warningRadius !== undefined && range > warningRadius ? 'soon' : undefined};
        return <div className="qd-cell-slot" key={id}>
          {cell.height === 1 && <i className="qd-ledge" style={place(radius, {...cell, height: .08})} aria-hidden="true"/>}
          <button type="button" className="qd-tile" style={{...position, '--field-ink': cell.ice ? '#86d3e0' : field?.color ?? 'transparent'} as CSSProperties} aria-label={label} data-hex={id} data-biome={flags.biome} data-solid={flags.solid} data-raised={flags.raised} data-field={flags.field} data-ice={flags.ice} data-move={flags.move} data-target={flags.target} data-area={flags.area} data-path={flags.path} data-landing={flags.landing} data-centre={flags.centre} data-blocked={flags.blocked} data-danger={flags.danger} tabIndex={focusCell === id ? 0 : -1} disabled={!!phase} onPointerEnter={event => {if (event.pointerType !== 'touch') onHover(cell)}} onFocus={() => {setFocusCell(id);onHover(cell)}} onKeyDown={event => navigate(event, cell)} onClick={() => {setFocusCell(id);onTile(cell)}}>
            <i className="qd-tile-mark" aria-hidden="true">{cell.well ? '✦' : flags.raised ? '▲' : solid ? '▦' : ''}</i>
            {props.threats.has(id) && <i className="mt-threat"/>}
            {props.destinations.has(id) && <b className="mt-destination">{props.destinations.get(id)}</b>}
          </button>
          {cell.biome === 'forest' && <i className="qd-tree" style={position} aria-hidden="true"/>}
        </div>;
      })}
    </div>
    <div className="mt-banks" aria-hidden="true"><i/><i/><i/><i/><i/><i/></div>
    {aimStyle && <span className="qd-aim-line" data-blocked={aim?.blocked} style={aimStyle} aria-hidden="true"/>}
    <DuelPieces state={state} previous={previous} seat={props.seat} selected={props.selected} phase={phase} clock={props.clock} playbackKey={props.playbackKey} spriteSize={spriteSize}/>
    {!phase && expectedClash && <span className="qd-forecast-clash" style={place(radius, {...expectedClash.point, height: getCell(state, expectedClash.point.q, expectedClash.point.r)?.height})} aria-hidden="true">◇ {expectedClash.name}?</span>}
  </div>;
}
