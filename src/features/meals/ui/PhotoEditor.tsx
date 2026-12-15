import {useRef,useState} from 'react';
import {useApp} from '@/app/providers/AppProvider';
import {compressImage} from '@/shared/lib/image';
import {usePicture} from './PictureStore';
import {MealPhoto} from './MealPhoto';

export function PhotoEditor({food,title,photoInHeader = false}:{food:string;title:string;photoInHeader?:boolean}) {
  const {useCases}=useApp();
  const {photo,loading,failed,retry}=usePicture(food);
  const input=useRef<HTMLInputElement>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [draft,setDraft]=useState<{image?:string;revision?:string}>();
  async function choose(file:File) {
    setBusy(true);setError(false);
    try {
      if (!file.type.startsWith('image/') || file.size>20000000) throw new Error();
      const image=await compressImage(file,1024,0.8);
      setDraft({image,revision:photo?.revision});
    } catch {setError(true)} finally {setBusy(false)}
  }
  async function confirm() {
    if (!useCases || busy || !draft) return;
    setBusy(true);setError(false);
    try {
      if (draft.image) await useCases.mealPhotos.savePhoto(food,draft.image,draft.revision);
      else if (draft.revision) await useCases.mealPhotos.deletePhoto(food,draft.revision);
      setDraft(undefined);retry();
    } catch {setError(true);retry()} finally {setBusy(false)}
  }
  return <section className="meal-picture">
    {(draft?.image || !photoInHeader) && <div className="meal-banner">
      {draft?.image ? <img className="meal-cover" src={draft.image} alt="پیش‌نمایش عکس غذا"/> : <MealPhoto food={food} title={title} className="meal-cover"/>}
      <strong data-meal-content>{title}</strong>
    </div>}
    {failed ? <button type="button" className="btn-secondary" onClick={retry}>دریافت دوبارهٔ عکس خانواده</button>
      : busy || loading ? <p role="status">در حال پردازش عکس…</p>
      : draft ? <>
        {!draft.image && <p>عکس شما برای همهٔ اعضای خانواده حذف شود؟</p>}
        <button type="button" className="btn-primary" onClick={confirm}>{draft.image?'ذخیرهٔ عکس':'تأیید حذف عکس'}</button>
        <button type="button" className="btn-secondary" onClick={()=>{setDraft(undefined);setError(false)}}>انصراف</button>
      </> : !photo || photo.mine ? <>
        <input hidden ref={input} type="file" accept="image/*" onChange={event=>{
          const file=event.target.files?.[0];event.target.value='';if(file) void choose(file);
        }}/>
        <button type="button" className="meal-text-button" onClick={()=>input.current?.click()}>{photo?'تغییر عکس':'افزودن عکس خانواده'}</button>
        {photo && <button type="button" className="meal-text-button" onClick={()=>setDraft({revision:photo.revision})}>حذف عکس من</button>}
      </> : null}
    {error && <p role="alert">تغییر عکس انجام نشد. عکس و اتصال را بررسی کنید و دوباره تلاش کنید.</p>}
  </section>;
}
