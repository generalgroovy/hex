'use client';

import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {CHAMPIONS, getChampion, getSignature, getSpell, type TeamPlan} from '../../lib/tactics-v18';
import {CHARACTER_DESIGN} from '../../lib/character-design-v13';
import {canonicalBuild} from '../../lib/character-creation-v17';
import {DUEL_STARTERS, duelSeed} from '../../lib/quick-duel';
import {CHARMS, STOPS, campHealth, restoreTrail, startTrail, takeTrail, trailCharms, trailChoices, trailFinished, trailIntent, trailTurn, validSeed, type Trail} from '../../lib/moontrail';
import ChampionFrames from './ChampionFrames';
import ElementIcon from './ElementIcon';
import DuelFight from './DuelFight';
import MoonValley from './MoonValley';
import './quick-duel.css';
import './moontrail.css';

const SAVE = 'hex-moontrail-v1';

function Sheet({title, close, children}: {title:string; close:()=>void; children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="mt-sheet" aria-label={title} onCancel={close}>
    <header><h2>{title}</h2><button aria-label="Close" onClick={close}>×</button></header>
    {children}
  </dialog>;
}

function PickHero({pair, slot, choose, close}: {pair:string[]; slot:number; choose:(id:string)=>void; close:()=>void}) {
  const [picked,setPicked] = useState(pair[slot]);
  const hero = getChampion(picked);
  const design = CHARACTER_DESIGN[picked];
  const kit = canonicalBuild(picked);
  const signature = getSignature(picked);
  return <Sheet title="Choose a champion" close={close}>
    <div className="mt-pick-body">
      <div className="mt-gallery">{CHAMPIONS.map(candidate =>
        <button key={candidate.id} title={candidate.name} aria-label={candidate.name} aria-pressed={candidate.id === picked} disabled={candidate.id === pair[1-slot]} onClick={() => setPicked(candidate.id)}>
          <ChampionFrames id={candidate.id} size={86} paused/>
        </button>)}</div>
      <div className="mt-dossier">
        <h3>{hero.name}</h3>
        <small>{hero.race} · {design.role}</small>
        <p>{design.description}</p>
        {[...kit.loadout,...((kit.affinities[signature.element] ?? 0) >= 3 ? [signature.id] : [])].map(id => {
          const spell = getSpell(id);
          return <div key={id}><ElementIcon spell={spell} size={19}/>{spell.name}</div>;
        })}
        <button className="mt-start" onClick={() => choose(picked)}>Choose {hero.name}</button>
      </div>
    </div>
  </Sheet>;
}

function Journey({trail, advance, retry, home}: {trail:Trail; advance:(side:number)=>void; retry:()=>void; home:()=>void}) {
  const depth = trail.path.length;
  const won = trail.battle.winner === 0;
  const finished = trailFinished(trail);
  const charms = trailCharms(trail);
  const party = trail.battle.units.filter(unit => !unit.owner);
  return <main className="mt-screen mt-route">
    <MoonValley/>
    <section className="mt-camp">
      <div className="mt-track" aria-label={String(depth + Number(won))+' battles won'}>{STOPS.map((name,i) =>
        <span key={name} title={name} data-won={i<depth || i===depth && won} data-next={!finished && i===depth+1}>◆</span>)}</div>
      <h1>{finished ? won ? 'Moonkeep is yours' : 'The fire fades' : STOPS[depth + 1]}</h1>
      <p>{finished ? (depth+Number(won)) + ' of 5 battles won · ' + trail.seed :
        depth === STOPS.length-2 ? 'The keepers take turns shielding each other until one falls.' : 'Take a charm and face its guardians.'}</p>
      <div className="mt-survivors">{party.map(hero => <span key={hero.id}>
        <ChampionFrames id={hero.championId} size={74}/>{hero.displayName} · {hero.hp}{!finished && ' → ' + campHealth(hero.hp,charms)} HP
      </span>)}</div>
      {!finished ? <div className="mt-fork">{trailChoices(trail.seed,trail.pair,depth+1).map(({enemies,charm},side) => {
        const gift = CHARMS[charm!];
        return <button key={side} onClick={() => advance(side)}>
          <span className="mt-gift"><ElementIcon element={gift.element} size={25}/>{gift.name}</span>
          <span>{gift.text}</span>
          <span className="mt-guests">{enemies.map(id => <span key={id}><ChampionFrames id={id} size={94}/>{getChampion(id).name}</span>)}</span>
          <strong>Take this path ›</strong>
        </button>;
      })}</div> : <button className="mt-start" onClick={retry}>Replay this seed</button>}
      <button className="mt-link" onClick={home}>Back to camp</button>
    </section>
  </main>;
}

export default function Moontrail({challenge}: {challenge?:string}) {
  const [pair,setPair] = useState<string[]>([...DUEL_STARTERS]);
  const [saved,setSaved] = useState<Trail | null>(null);
  const [view,setView] = useState<'home'|'battle'|'route'>('home');
  const [panel,setPanel] = useState<number|'new'|'modes'|null>(null);
  const [seed,setSeed] = useState(challenge && validSeed(challenge) ? challenge : '');
  const [message,setMessage] = useState('');
  const [ready,setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const data = localStorage.getItem(SAVE);
        if (data) {
          const run = restoreTrail(JSON.parse(data));
          setSaved(run);
          setPair(run.pair);
        }
      } catch { setMessage('Could not load this browser’s run.'); }
      setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const intent = useMemo(() => view === 'battle' && saved ? trailIntent(saved.battle) : {orders:[]},[saved,view]);

  function save(next: Trail) {
    setSaved(next);
    setPanel(null);
    setView('battle');
    try {
      localStorage.setItem(SAVE,JSON.stringify(next));
      setMessage('');
    } catch {setMessage('Browser storage is full or disabled. Keep this tab open.')}
  }
  function launch(requestedSeed = seed) {
    save(startTrail(requestedSeed || duelSeed().slice(0,6),pair));
  }
  function commit(orders:TeamPlan) {
    if (!saved) return;
    try { save(trailTurn(saved,orders,intent)); }
    catch (error) {setMessage(error instanceof Error ? error.message : 'Check your orders.')}
  }
  const home = () => setView('home');
  const resume = saved && !trailFinished(saved);
  if (saved && view === 'route') return <Journey trail={saved} home={home} advance={side=>save(takeTrail(saved,side))} retry={()=>save(startTrail(saved.seed,saved.pair))}/>;
  if (saved && view === 'battle') {
    const depth = saved.path.length;
    return <DuelFight key={saved.seed+'-'+depth} state={saved.battle} seat={0} matchId={saved.seed+'-'+depth}
      online={false} locked={false} busy={false} rematchReady={false} notice={message}
      onCommit={commit} onLeave={home} onRematch={()=>setView('route')}
      expedition={{trail:saved, intent, label: (depth+1)+'/5 · '+STOPS[depth], seed:saved.seed, charms:trailCharms(saved), finished:trailFinished(saved)}}/>;
  }
  return <main className="mt-screen">
    <MoonValley/>
    <div className="mt-title"><h1>H.E.X.</h1><span>Moontrail</span></div>
    <div className="mt-travellers" aria-hidden="true">{pair.map((id,i)=><div key={id}><ChampionFrames id={id} size={220} facing={i ? 6 : 2}/></div>)}</div>
    <section className="mt-home">
      <div className="mt-picks">{pair.map((id,i)=>{
        const hero = getChampion(id);
        return <button key={id} onClick={()=>setPanel(i)} aria-label={'Change '+hero.name}>
          <ElementIcon element={hero.element} size={22}/>
          <span>{hero.name}<small>{CHARACTER_DESIGN[id].role}</small></span><b>›</b>
        </button>;
      })}</div>
      {resume && <button className="mt-start" onClick={()=>{setPair(saved.pair);setView(saved.battle.winner===null?'battle':'route')}}>Continue · {saved.path.length+1}/5 {saved.pair.some((id,i)=>id!==pair[i]) && <small>{saved.pair.map(id=>getChampion(id).name).join(' + ')}</small>}</button>}
      <button disabled={!ready} className={resume?'mt-secondary':'mt-start'} onClick={()=>resume ? setPanel('new') : launch()}>{challenge && seed ? 'Play '+seed : resume ? 'New run' : 'Start run'} <span>›</span></button>
      <a className="mt-secondary" href="/tower?play=friends">Co-op Tower <span>2–6</span></a>
      <div className="mt-links">{resume ? <small>Seed · {saved.seed}</small> : <button onClick={()=>setPanel('new')}>Run seed</button>}<button onClick={()=>setPanel('modes')}>More modes</button></div>
      {message && <small role="status">{message}</small>}
    </section>
    {typeof panel === 'number' && <PickHero pair={pair} slot={panel} choose={id=>{setPair(pair.map((hero,i)=>i===panel?id:hero));setPanel(null)}} close={()=>setPanel(null)}/>}
    {panel==='new' && <Sheet title="New run" close={()=>setPanel(null)}>
      <form className="mt-new" onSubmit={event=>{event.preventDefault();launch()}}>
        <label>Seed<input autoFocus placeholder="Random" maxLength={10} value={seed} onChange={event=>setSeed(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''))}/></label>
        <p>Win five battles. Keep your charms and wounds between fights.</p>
        {resume && <p>This replaces your run on {saved.seed} with {pair.map(id=>getChampion(id).name).join(' and ')}.</p>}
        <button className="mt-start">{resume ? 'Replace run' : 'Start run'}</button>
      </form>
    </Sheet>}
    {panel==='modes' && <Sheet title="More modes" close={()=>setPanel(null)}>
      <nav className="mt-other">
        <a href="/fight">Quick duel <span>Solo or friend</span></a>
        <a href="/tower">Tower <span>Solo or co-op</span></a>
        <a href="/skirmish">Arena <span>2–6 players</span></a>
        <a href="/story">Story <span>Campaign</span></a>
        <a href="/saves">Saves <span>Legacy modes</span></a>
      </nav>
    </Sheet>}
  </main>;
}
