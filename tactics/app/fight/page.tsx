import QuickDuel from '../components/QuickDuel';

export const metadata = {title: 'Duel · H.E.X.', description: 'Challenge a friend to a simultaneous elemental duel.'};

export default async function FightPage({searchParams}: {searchParams: Promise<{room?: string | string[]}>}) {
  const {room} = await searchParams;
  return <QuickDuel invite={typeof room === 'string' ? room : ''}/>;
}
