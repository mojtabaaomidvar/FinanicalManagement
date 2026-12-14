import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';
import {useApp} from '@/app/providers/AppProvider';
import {useHouseholdRefresh} from '@/shared/lib/useHouseholdRefresh';
import type {FamilyPhoto} from '@/domain/meal/meal.repository';

type Store = { revisions: Record<string,string> | null; retry: () => void; failed: boolean };
const Pictures = createContext<Store>({revisions:null,retry:()=>{},failed:false});

export function PictureStore({children,enabled}:{children:ReactNode;enabled:boolean}) {
  const {useCases} = useApp();
  const [revisions,setRevisions] = useState<Store['revisions']>(null);
  const [failed,setFailed] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const retry = () => setAttempt(n=>n+1);
  useHouseholdRefresh(retry);
  useEffect(()=>{
    if (!enabled || !useCases) return;
    let active = true;
    setFailed(false);
    void useCases.mealPhotos.photos().then(rows=>{if(active) setRevisions(rows)})
      .catch(()=>{if(active){setRevisions(null);setFailed(true)}});
    window.addEventListener('focus',retry);
    return ()=>{active=false;window.removeEventListener('focus',retry)};
  },[enabled,useCases,attempt]);
  return <Pictures.Provider value={{revisions:enabled?revisions:null,failed,retry}}>{children}</Pictures.Provider>;
}

export function usePicture(key?:string) {
  const store = useContext(Pictures);
  const {useCases} = useApp();
  const revision = key && store.revisions?.[key];
  const [result,setResult] = useState<{key:string;revision:string;photo:FamilyPhoto|null}>();
  useEffect(()=>{
    if (!key || !revision || !useCases) return;
    let active=true;
    void useCases.mealPhotos.photo(key).then(photo=>{
      if(active) setResult({key,revision,photo});
    }).catch(()=>{if(active) setResult({key,revision,photo:null})});
    return ()=>{active=false};
  },[revision,key,useCases,store.revisions]);
  const current = result && result.key===key && result.revision===revision ? result : undefined;
  return {photo:current?.photo, failed:store.failed || current?.photo===null,
    loading:!store.revisions || Boolean(revision && !current),retry:store.retry};
}
