'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import ChampionFrames from './ChampionFrames';
import DuelFight from './DuelFight';
import ElementIcon from './ElementIcon';
import {CHAMPIONS, chooseAIPlan, getChampion, getSignature, getSpell, resolveRound, restoreSimState, type SimState, type TeamPlan} from '../../lib/tactics-v18';
import {isDuelMap} from '../../lib/arena-v17';
import {createSoloDuel, DUEL_RIVALS, DUEL_STARTERS, duelCharacters, duelCode, duelInvitePath, duelSeed} from '../../lib/quick-duel';
import {normalizeArenaCode, validArenaSession, type ArenaRoom, type ArenaSession} from '../../lib/skirmish-client-v18';
import './quick-duel.css';

const SOLO_KEY = 'hex-quick-duel-solo';
const LAST_ROOM_KEY = 'hex-quick-duel-last';
const seatKey = (code: string) => 'hex-quick-duel-seat:' + code;
const tokenKey = (code?: string) => 'hex-quick-duel-pending:' + (code ?? 'create');
const API = '/api/skirmishes-v18';

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The open page can still play when the browser disables persistent storage.
  }
}
function rememberedSeat(code: string | null): ArenaSession | null {
  if (!code || !duelCode(code)) return null;
  try {
    const cached: unknown = JSON.parse(read(seatKey(code)) ?? 'null');
    return validArenaSession(cached, code) && cached.seat < 2 ? cached : null;
  } catch { return null; }
}
function clientToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
}
class RoomIssue extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}
async function roomRequest(path: string, body?: Record<string, unknown>, token?: string) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {...(body ? {'Content-Type': 'application/json'} : {}), ...(token ? {Authorization: 'Bearer ' + token} : {})},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json().catch(() => ({})) as {room?: ArenaRoom; error?: string};
  if (!response.ok) throw new RoomIssue(result.error || 'The room could not be reached.', response.status);
  if (result.room?.preset !== 'duel') throw new RoomIssue('That room belongs to Arena. Use its original invite.', 409);
  return result.room;
}
const roomMessage = (error: unknown) => error instanceof RoomIssue ? error.message : 'Connection interrupted. Try again.';

function LandingArt() {
  return <div className="qd-landscape" aria-hidden="true">
    <span className="qd-land-pad"/>
    <span className="qd-land-water"/>
    <span className="qd-land-tree"/>
    <span className="qd-land-fern"/>
    <span className="qd-land-stone"/>
    <span className="qd-land-actor qd-land-left"><ChampionFrames id="oh_tipi" facing={2} size={154}/></span>
    <span className="qd-land-actor qd-land-right"><ChampionFrames id="steezo" facing={6} size={136}/></span>
    <span className="qd-land-mark"><ElementIcon element="water" size={23}/><i/><ElementIcon element="fire" size={23}/></span>
  </div>;
}

function Roster({heroes, choose}: {heroes: string[]; choose: (slot: number, id: string) => void}) {
  const [slot, setSlot] = useState<number | null>(null);
  const [filter, setFilter] = useState('');
  const champion = slot === null ? null : getChampion(heroes[slot]);
  const picked = champion ? duelCharacters([champion.id])[0] : null;
  const signature = champion ? getSignature(champion.id) : null;
  return <section className="qd-roster" aria-label="Your champions">
    <div className="qd-roster-pair">{heroes.map((id, index) => {
      const hero = getChampion(id);
      return <button key={index} type="button" className="qd-pick" aria-expanded={slot === index} onClick={() => {setSlot(slot === index ? null : index);setFilter('')}}>
        <ChampionFrames id={id} size={58} paused/><span><strong>{hero.name}</strong><small><ElementIcon element={hero.element} size={15}/> Change</small></span>
      </button>;
    })}</div>
    {slot !== null && champion && picked && <div className="qd-catalog">
      <div className="qd-catalog-head"><label><span>Find a champion</span><input type="search" value={filter} onChange={event => setFilter(event.target.value)}/></label><button type="button" className="qd-button" onClick={() => setSlot(null)}>Done</button></div>
      <div className="qd-catalog-current"><strong>{champion.name}</strong><span>{[...picked.loadout.map(id => getSpell(id).name), ...(signature && (picked.affinities[signature.element] ?? 0) >= 3 ? [signature.name] : [])].join(' · ')}</span></div>
      <div className="qd-catalog-grid">{CHAMPIONS.filter(hero => hero.name.toLowerCase().includes(filter.trim().toLowerCase())).map(hero => <button type="button" key={hero.id} className="qd-catalog-choice" aria-pressed={hero.id === heroes[slot]} disabled={hero.id === heroes[1 - slot]} onClick={() => choose(slot, hero.id)}>
        <ChampionFrames id={hero.id} size={48} paused/><span>{hero.name}</span>
      </button>)}</div>
    </div>}
  </section>;
}

export default function QuickDuel({invite = ''}: {invite?: string}) {
  const [heroes, setHeroes] = useState<string[]>([...(invite ? DUEL_RIVALS : DUEL_STARTERS)]);
  const [screen, setScreen] = useState<'menu' | 'join'>(invite ? 'join' : 'menu');
  const [codeInput, setCodeInput] = useState(invite);
  const [session, setSession] = useState<ArenaSession | null>(null);
  const [lastRoom, setLastRoom] = useState<ArenaSession | null>(null);
  const [room, setRoom] = useState<ArenaRoom | null>(null);
  const [solo, setSolo] = useState<SimState | null>(null);
  const [savedSolo, setSavedSolo] = useState<SimState | null>(null);
  const [soloKey, setSoloKey] = useState('solo');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState('');
  const pending = useRef(false);
  const shareUrl = session && origin ? new URL(duelInvitePath(session.code), origin).href : '';

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setOrigin(window.location.origin);
      const code = normalizeArenaCode(invite);
      if (invite && duelCode(code)) {
        const existing = rememberedSeat(code);
        if (existing) setSession(existing);
      }
      if (!invite) {
        setLastRoom(rememberedSeat(read(LAST_ROOM_KEY)));
        try {
          const saved = read(SOLO_KEY);
          const battle = saved ? restoreSimState(JSON.parse(saved)) : null;
          if (battle && isDuelMap(battle.mapId) && battle.winner === null) setSavedSolo(battle);
        } catch {
          setNotice('The previous solo duel could not be restored.');
        }
      }
      setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [invite]);

  useEffect(() => {
    if (!session) return;
    const current = session;
    let active = true, running = false;
    async function refresh() {
      if (running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const result = await roomRequest(API + '/' + current.code, undefined, current.token);
        if (!active) return;
        setRoom(previous => previous?.code === result.code && previous.version > result.version ? previous : result);
        setNotice(current => current === 'Connection interrupted. Try again.' ? '' : current);
      } catch (error) {
        if (!active) return;
        setNotice(roomMessage(error));
        if (error instanceof RoomIssue && [401, 404, 409].includes(error.status)) {
          store(seatKey(current.code), null);
          if (read(LAST_ROOM_KEY) === current.code) store(LAST_ROOM_KEY, null);
          setLastRoom(null);
          setSession(null);
          setRoom(null);
          setCodeInput(current.code);
          setScreen('join');
        }
      } finally { running = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 1700);
    document.addEventListener('visibilitychange', refresh);
    return () => {active = false;window.clearInterval(timer);document.removeEventListener('visibilitychange', refresh)};
  }, [session]);

  const choose = (slot: number, id: string) => setHeroes(values => values.map((current, index) => index === slot ? id : current));
  function keepSolo(state: SimState) {
    setSolo(state);
    store(SOLO_KEY, JSON.stringify(state));
  }
  function startSolo() {
    setNotice('');
    keepSolo(createSoloDuel(heroes, savedSolo || read(SOLO_KEY) ? duelSeed() : 'BROOK'));
  }
  function commitSolo(plan: TeamPlan) {
    if (!solo) return;
    try {
      keepSolo(resolveRound(solo, [plan, chooseAIPlan(solo, 1)]));
      setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Choose a legal order.'); }
  }
  function soloRematch() {
    if (!solo) return;
    setSoloKey('solo-' + duelSeed());
    const team = solo.units.filter(unit => unit.owner === 0).map(unit => unit.championId);
    keepSolo(createSoloDuel(team, solo.mapId.split(':')[2]));
  }
  async function enter(code?: string) {
    if (pending.current) return;
    if (code !== undefined && !duelCode(code)) {setNotice('Paste a duel link or enter its 12-character code.');return}
    const stored = code ? rememberedSeat(code) : null;
    if (stored) {
      setSession(stored);
      setNotice('');
      window.history.replaceState(null, '', duelInvitePath(stored.code));
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice('');
    const key = tokenKey(code), old = read(key);
    const token = old && /^[a-f0-9]{64}$/.test(old) ? old : clientToken();
    store(key, token);
    try {
      const next = await roomRequest(API, {
        action: code ? 'join' : 'create', preset: 'duel', name: code ? 'Player 2' : 'Player 1',
        characters: duelCharacters(heroes), clientToken: token,
        ...(code ? {code} : {mode: 'free-for-all', playerCount: 2, seed: duelSeed()}),
      });
      const ownSeat = {code: next.code, token, seat: next.yourSeat};
      store(seatKey(next.code), JSON.stringify(ownSeat));
      store(LAST_ROOM_KEY, next.code);
      store(key, null);
      setRoom(next);
      setSession(ownSeat);
      setLastRoom(ownSeat);
      window.history.replaceState(null, '', duelInvitePath(next.code));
    } catch (error) { setNotice(roomMessage(error)); }
    finally {pending.current = false;setBusy(false)}
  }
  async function onlineAction(action: 'plan' | 'rematch', plan?: TeamPlan) {
    if (!session || !room || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const next = await roomRequest(API + '/' + session.code, {action, matchId: room.matchId, round: room.state?.round, ...(plan ? {plan} : {})}, session.token);
      setRoom(previous => previous?.code === next.code && previous.version > next.version ? previous : next);
    } catch (error) {setNotice(roomMessage(error))}
    finally {pending.current = false;setBusy(false)}
  }
  function submitInvite(event: FormEvent) {
    event.preventDefault();
    void enter(normalizeArenaCode(codeInput));
  }
  async function copyInvite() {
    if (!shareUrl) return;
    try {await navigator.clipboard.writeText(shareUrl);setCopied(true)}
    catch {setNotice('Select the link and copy it to share.')}
  }

  // A host can reach /fight through replaceState without mounting the invite route.
  // Return through a full navigation so the menu always starts from its own route state.
  const openMenu = () => window.location.assign(new URL('/', window.location.origin));
  function leaveSolo() {
    setSavedSolo(solo?.winner === null ? solo : null);
    setSolo(null);
    setNotice('');
  }
  if (solo) return <DuelFight state={solo} matchId={soloKey} seat={0} online={false} locked={false} busy={false} rematchReady={false} notice={notice} onCommit={commitSolo} onRematch={soloRematch} onLeave={leaveSolo}/>;
  if (session && room?.state) return <DuelFight state={room.state} matchId={room.matchId} seat={session.seat} online locked={!!room.locked[session.seat]} busy={busy} rematchReady={!!room.rematch[session.seat]} notice={notice} onCommit={plan => void onlineAction('plan', plan)} onRematch={() => void onlineAction('rematch')} onLeave={openMenu}/>;
  return <main className="qd-shell qd-entry">
    <div className="qd-lobby">
      <div className="qd-lobby-art"><h1>H.E.X.</h1><LandingArt/></div>
      <div className="qd-lobby-body">
        {session ? <>
          <h2>{room ? 'Waiting for your friend' : 'Rejoining duel'}</h2>
          {room && <><div className="qd-waiting-team" aria-label="Your pair">{room.players[session.seat]?.characters.map(character => <span key={character.championId}><ChampionFrames id={character.championId} size={64} paused/><strong>{character.name}</strong></span>)}</div>
          <label className="qd-field-label" htmlFor="qd-invite">Invite link</label>
          <div className="qd-share"><input id="qd-invite" type="url" value={shareUrl} readOnly onFocus={event => event.currentTarget.select()}/><button type="button" className="qd-button qd-primary" onClick={() => void copyInvite()}>{copied ? 'Copied' : 'Copy link'}</button></div></>}
          <button type="button" className="qd-text-link" onClick={openMenu}>‹ Menu</button>
        </> : <>
          <h2>{screen === 'join' ? 'Join a duel' : 'Choose your pair'}</h2>
          <Roster heroes={heroes} choose={choose}/>
          {screen === 'join' ? <form className="qd-join" onSubmit={submitInvite}>
            {!invite || !duelCode(normalizeArenaCode(codeInput)) ? <label className="qd-field-label">Invite link or room code<input type="text" value={codeInput} onChange={event => setCodeInput(event.target.value)} autoComplete="off" spellCheck={false}/></label> : null}
            <button className="qd-button qd-primary" disabled={!ready || busy}>{busy ? 'Joining…' : 'Join duel'}</button>
            <button type="button" className="qd-text-link" onClick={() => {if (invite) openMenu(); else {setScreen('menu');setNotice('')}}}>‹ Menu</button>
          </form> : <>
            <div className="qd-launch-actions">
              <button type="button" className="qd-button qd-primary" disabled={!ready || busy} onClick={startSolo}>Solo battle</button>
              <button type="button" className="qd-button qd-secondary" disabled={!ready || busy} onClick={() => void enter()}>{busy ? 'Creating…' : 'Play a friend'}</button>
            </div>
            <div className="qd-lobby-links">
              <button type="button" className="qd-text-link" onClick={() => {setScreen('join');setNotice('')}}>Enter a room code</button>
              {lastRoom && <a className="qd-text-link" href={duelInvitePath(lastRoom.code)}>Resume friend duel</a>}
              {savedSolo && <button type="button" className="qd-text-link" onClick={() => {setSolo(savedSolo);setNotice('')}}>Resume solo</button>}
            </div>
          </>}
        </>}
        {notice && <p className="qd-notice" role="status">{notice}</p>}
        {!session && screen === 'menu' && <details className="qd-more"><summary>More modes</summary><nav aria-label="Other game modes"><a href="/story">Story</a><a href="/tower">Tower</a><a href="/tower?play=friends">Co-op Tower</a><a href="/skirmish">Arena · 2–6 players</a><a href="/saves">Saves</a></nav></details>}
      </div>
    </div>
  </main>;
}
