import {redirect} from 'next/navigation';
import Moontrail from './components/Moontrail';

/** Existing invitation and seeded-map links keep their original rules. */
export default async function Home({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const query=await searchParams;
 if(query.room!==undefined||query.seed!==undefined){
  const legacy=new URLSearchParams();
  for(const key of ['room','seed']){const value=query[key];if(typeof value==='string')legacy.set(key,value);}
  redirect(`/v16?${legacy.toString()}`);
 }
 return <Moontrail challenge={typeof query.trail === 'string' ? query.trail.toUpperCase() : undefined}/>;
}
