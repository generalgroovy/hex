import {duelMapId} from './arena-v17.ts';
import {canonicalBuild} from './character-creation-v17.ts';
import {createSimGame, fieldCombination, isCellSolid, surfaceTraits, terrainCover, type SimCell, type SimEvent, type SimState} from './tactics-v18.ts';
import {BIOME_NAMES} from './arena-v7.ts';
import {combinationById, combinationFor} from './combinations-v16.ts';
import {getSpell} from './spells-v16.ts';
import {distance, type Point} from './game.ts';

export const DUEL_STARTERS = ['oh_tipi', 'steezo'] as const;
export const DUEL_RIVALS = ['treevor_mason', 'red_baron'] as const;

export function createSoloDuel(heroes: readonly string[], seed = 'BROOK'): SimState {
  return createSimGame({
    seed: duelMapId(seed),
    rosters: [[...heroes], [...DUEL_RIVALS]],
  });
}

export const duelCharacters = (heroes: readonly string[]) => heroes.map(canonicalBuild);
export const duelCode = (value: string) => /^[2-9A-HJ-NP-Z]{12}$/.test(value);
export const duelInvitePath = (code: string) => '/fight?room=' + encodeURIComponent(code);
export const duelPointKey = ({q, r}: Point) => q + ',' + r;

export function duelSeed() {
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function duelTerrainName(cell: SimCell) {
  if (cell.barrier) return 'Cairn';
  if (cell.ice) return 'Ice';
  return fieldCombination(cell)?.name ?? (cell.well ? 'Spring' : BIOME_NAMES[cell.biome]);
}

export function duelTerrainNote(cell: SimCell) {
  const field = fieldCombination(cell);
  const notes: string[] = [];
  if (isCellSolid(cell)) notes.push('Blocks movement and shots through it.');
  if (cell.height) notes.push('Blocks sight between lower hexes. Cast 1 hex farther downhill.');
  if (cell.well) notes.push('Recover 1 extra Flux here.');
  const cover = terrainCover(cell);
  if (cover) notes.push(`Cover absorbs ${cover} ordinary spell damage.`);
  if (!isCellSolid(cell)) {
    const traits = surfaceTraits(cell);
    if (traits.length) notes.push(...traits.map(trait => trait.description));
    else if (cell.biome === 'marsh') notes.push('Costs 2 movement to enter.');
  }
  if (field?.mechanics.damageScale === 'half') notes.push('Halves incoming spell damage before protection.');
  else if (field) notes.push(field.shortRule + '.');
  return notes.join(' ');
}

export function duelImpactReaction(state: SimState) {
  const events = state.lastResolution;
  const contacts = events.flatMap(event => {
    if (event.kind !== 'clash' || event.q === undefined || event.r === undefined) return [];
    return [{...event, point: {q: event.q, r: event.r}}];
  });
  const impacts = events.flatMap(event => event.kind === 'cast' && event.to && !contacts.some(contact => contact.participants?.includes(event.unitId ?? '')) ? [event.to] : []);
  impacts.push(...contacts.map(contact => contact.point));
  return events.flatMap(event => {
    if (event.kind !== 'reaction' || event.q === undefined || event.r === undefined || !event.terrain) return [];
    const point = {q: event.q, r: event.r};
    if (contacts.some(contact => contact.terrain === event.terrain && distance(contact.point, point) <= (contact.radius ?? 1))) return [];
    const field = combinationById(event.terrain);
    return field ? [{point, field, reach: Math.min(...impacts.map(impact => distance(impact, point)), state.boardRadius * 2)}] : [];
  }).sort((a, b) => a.reach - b.reach || b.field.elements.length - a.field.elements.length)[0];
}

export function duelRecap(state: SimState): string[] {
  const events = state.lastResolution;
  const label = (id?: string) => state.units.find(unit => unit.id === id)?.displayName ?? 'Champion';
  const outcome = (event: SimEvent) => {
    if (event.kind === 'defeat') return `${label(event.unitId)} falls.`;
    if (event.kind === 'clash') {
      const spells = (event.participants ?? []).flatMap(id => {
        const cast = events.find(entry => entry.kind === 'cast' && entry.unitId === id);
        return cast?.spellId ? [getSpell(cast.spellId).name] : [];
      });
      return `${spells.join(' + ')} made ${combinationFor(event.elements ?? [])?.name ?? 'an elemental field'}.`;
    }
    if (event.kind === 'fizzle') return event.text;
    if (event.kind === 'bounce') return `${label(event.unitId)} was blocked.`;
    return `${label(event.unitId)} ${event.kind === 'heal' ? 'recovered' : 'lost'} ${event.amount} HP.`;
  };
  const field = duelImpactReaction(state)?.field;
  const priorities: SimEvent['kind'][] = ['clash', 'defeat', 'reaction', 'fizzle', 'bounce', 'damage', 'heal'];
  return [...new Set(priorities.flatMap(kind => kind === 'reaction' ? (field ? [field.name + ' formed.'] : []) : events.filter(event => event.kind === kind && (kind !== 'damage' && kind !== 'heal' || event.amount)).map(outcome)))].slice(0, 3);
}
