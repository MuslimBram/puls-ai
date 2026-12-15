import { useEffect, useRef, useState } from "react";
import { saveVideoFile } from "./studioVideoFiles";
import { findStudioAssets } from "./studioCommonsAssets";
import { StudioAssetSearch } from "./StudioAssetSearch";
import { audioSeconds, exportStudioVideo, fitScenesToSeconds, normalizeScenes, permittedAsset, roughCut, targetMontageSeconds, videoCredits, VIDEO_MAX_SECONDS, type Scene, type VideoAsset } from "./videoStudio";

type Props = { value: Record<string,unknown>; onChange:(value:Record<string,unknown>)=>void; brief?:string };
export function VideoStudioPanel({value,onChange,brief}:Props) {
  const scenes=normalizeScenes(value.scenes);
  const total=scenes.reduce((sum,s)=>sum+s.duration,0);
  const [error,setError]=useState("");
  const [assembling,setAssembling]=useState(false);
  const [uploading,setUploading]=useState(false);
  const searchController=useRef<AbortController|null>(null);
  const plan=typeof value.videoPlan==="object"&&value.videoPlan!==null?value.videoPlan as Record<string,unknown>:null;
  const defaultQuery=(typeof plan?.search==="string"&&plan.search.trim()?plan.search:(brief??"").trim().split(/\s+/).slice(0,5).join(" ")).slice(0,120);
  const [keywords,setKeywords]=useState(defaultQuery);
  const [seconds,setSeconds]=useState(() => targetMontageSeconds(brief ?? ""));
  useEffect(() => setSeconds(targetMontageSeconds(brief ?? "")), [brief]);
  useEffect(()=>setKeywords(defaultQuery),[defaultQuery]);
  const [progress,setProgress]=useState<number|null>(null);
  // The voice stays in this browser tab only; it is not saved in the project.
  const [voice,setVoice]=useState<{file:File;seconds:number}|null>(null);
  const [output,setOutput]=useState<{url:string;extension:string;credits:string}|null>(null);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>{controller.current?.abort();searchController.current?.abort();},[]);
  useEffect(()=>()=>{if(output) URL.revokeObjectURL(output.url);},[output]);
  const save=(next:Scene[])=>{ onChange({...value,scenes:normalizeScenes(next)}); setOutput(null); setError(""); };
  const add=(asset?:VideoAsset)=>{
    if(asset&&!permittedAsset(asset)) {setError("Ky rezultat nuk ka një burim dhe licencë të verifikueshme për eksport.");return;}
    if(total>=VIDEO_MAX_SECONDS || scenes.length>=100){setError("Montazhi ka arritur kufirin prej 5 minutash ose 100 skenash.");return;}
    save([...scenes,{id:crypto.randomUUID(),duration:Math.min(5,VIDEO_MAX_SECONDS-total),start:0,caption:"",...(asset&&{asset})}]);
  };
  const upload=async(file:File)=>{
    setUploading(true);setError("");
    try{
      const id=await saveVideoFile(file);
      save([...scenes,{id:crypto.randomUUID(),duration:Math.min(5,VIDEO_MAX_SECONDS-total),start:0,caption:"",upload:{id,name:file.name}}]);
    }catch(e){setError(e instanceof Error?e.message:"Videoja lokale nuk u ruajt.");}
    finally{setUploading(false);}
  };
  const addVoice=async(file:File)=>{
    setError("");
    if(file.size>50*1024*1024){setError("Zgjidh një audio deri në 50 MB.");return;}
    try{ setVoice({file,seconds:await audioSeconds(file)}); }
    catch(e){ setVoice(null); setError(e instanceof Error?e.message:"Audioja nuk u lexua."); }
  };
  const fitToVoice=()=>{
    if(!voice||!scenes.length) return;
    if(voice.seconds>VIDEO_MAX_SECONDS){setError("Audioja është mbi 5 minuta. Shkurtoje para se ta bashkosh.");return;}
    save(fitScenesToSeconds(scenes,voice.seconds));
  };
  const assemble=async()=>{
    const active=new AbortController();
    searchController.current=active; setAssembling(true);setError("");
    try{
      const {assets}=await findStudioAssets(keywords,"all",active.signal);
      if(active.signal.aborted)return;
      const target=Math.max(0,Math.min(VIDEO_MAX_SECONDS-total,Math.round(seconds)-total));
      const captions=Array.isArray(plan?.captions)?plan.captions.filter((c):c is string=>typeof c==="string"):[];
      const picked=roughCut(target,assets,captions).slice(0,100-scenes.length);
      if(!picked.length) {setError("Nuk u gjet material i ripërdorshëm, ose kohëzgjatja e projektit është arritur. Provo një term tjetër ose rrit sekondat.");return;}
      save([...scenes,...picked.map((scene)=>({...scene,id:crypto.randomUUID(),start:0}))]);
      if(picked.reduce((n,scene)=>n+scene.duration,0)<target) setError("U shtuan materialet e gjetura. Për kohëzgjatjen e plotë shto më shumë pamje ose zgjat skenat.");
    }catch(e){if(!active.signal.aborted)setError(e instanceof Error?e.message:"Kërkimi dështoi.");}
    finally{if(!active.signal.aborted)setAssembling(false);}
  };
  const edit=(id:string, patch:Partial<Scene>)=>save(scenes.map(s=>s.id===id?{...s,...patch}:s));
  const move=(i:number,delta:number)=>{
    const other=i+delta;
    if(other<0 || other>=scenes.length) return;
    const next=[...scenes];
    [next[i],next[other]]=[next[other],next[i]];
    save(next);
  };
  const start=async()=>{
    const active=new AbortController();
    controller.current=active; setProgress(0); setError(""); setOutput(null);
    try {
      const result=await exportStudioVideo(scenes,active.signal,setProgress,voice?.file);
      if(!active.signal.aborted)setOutput({url:URL.createObjectURL(result.blob),extension:result.extension,credits:videoCredits(scenes)});
    } catch(e) { if(!active.signal.aborted)setError(e instanceof Error?e.message:"Eksporti dështoi."); }
    finally { if(controller.current===active){controller.current=null;if(!active.signal.aborted)setProgress(null);} }
  };
  const downloadCredits=()=>{
    if(!output?.credits)return;
    const url=URL.createObjectURL(new Blob([output.credits],{type:"text/plain;charset=utf-8"}));
    const anchor=document.createElement("a");anchor.href=url;anchor.download="leah-burimet-dhe-licencat.txt";anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
  };
  const busy=progress!==null;
  return <section className="space-y-3">
    <header>
      <h3 className="font-semibold">Montazh video deri në 5 minuta</h3>
      <p className="text-sm text-muted-foreground">Zgjidh foto ose video të ripërdorshme, cakto radhën dhe shto titra. Montazhi bëhet lokalisht, pa tokenë. Audioja e klipeve nuk përdoret; zërin e shton vetë më poshtë.</p>
    </header>
    <fieldset disabled={busy||assembling||uploading} className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">Fjalë kyçe për montazhin paraprak
          <input className="block w-full rounded border bg-background px-2 py-1" value={keywords} maxLength={120} onChange={e=>setKeywords(e.target.value)} />
        </label>
        <label className="block text-sm">Kohëzgjatja e synuar (sekonda)
          <input className="block w-28 rounded border bg-background px-2 py-1" type="number" min={1} max={300} value={seconds} onChange={e=>setSeconds(Math.min(300,Math.max(1,Number(e.target.value))))} />
        </label>
        <button type="button" disabled={keywords.trim().length<2||total>=seconds||scenes.length>=100} className="rounded border px-3 py-1.5 text-sm disabled:opacity-40" onClick={()=>void assemble()}>{assembling?"Po kërkoj…":"Mblidh materiale në montazh"}</button>
      </div>
      <StudioAssetSearch initialQuery={keywords} onSelect={add}/>
      <label className="block text-sm">Shto videon tënde (ruhet vetëm në këtë shfletues)
        <input aria-label="Shto videon tënde" type="file" accept="video/mp4,video/webm,video/ogg,video/quicktime" className="block w-full text-xs" disabled={total>=VIDEO_MAX_SECONDS||scenes.length>=100} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file) void upload(file);}} />
      </label>
      <button type="button" className="rounded border px-3 py-1.5 text-sm" onClick={()=>add()}>Shto skenë Green Screen</button>
      <div className="space-y-1 rounded border p-3 text-sm">
        <label className="block">Shto zërin (audio e krijuar te LEAH ose e jotja)
          <input aria-label="Shto audion" type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/webm,audio/x-m4a,.mp3,.wav,.m4a,.ogg" className="block w-full text-xs" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file) void addVoice(file);}} />
        </label>
        {voice&&<div className="flex flex-wrap items-center gap-3">
          <span>{voice.file.name} · {Math.floor(voice.seconds/60)}:{String(Math.round(voice.seconds)%60).padStart(2,"0")}</span>
          <button type="button" disabled={!scenes.length} className="underline disabled:opacity-40" onClick={fitToVoice}>Përshtat skenat me kohën e zërit</button>
          <button type="button" className="underline" onClick={()=>setVoice(null)}>Hiq zërin</button>
        </div>}
      </div>
      <p className="text-sm" aria-live="polite">Kohëzgjatja: {Math.floor(total/60)}:{String(total%60).padStart(2,"0")} / 5:00</p>
      <ol className="space-y-2">
        {scenes.map((s,i)=><li key={s.id} className="space-y-2 rounded border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm">{i+1}. {s.asset?.title??s.upload?.name??"Green Screen"}</strong>
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" disabled={i===0} className="underline disabled:opacity-40" onClick={()=>move(i,-1)}>Lart</button>
              <button type="button" disabled={i===scenes.length-1} className="underline disabled:opacity-40" onClick={()=>move(i,1)}>Poshtë</button>
              <button type="button" className="underline" onClick={()=>save(scenes.filter(x=>x.id!==s.id))}>Hiq</button>
            </div>
          </div>
          {!s.asset&&!s.upload && <div aria-label="Sfond me ngjyrë jeshile" className="h-8 rounded bg-[#00ff00]"/>}
          {s.asset && <a href={s.asset.sourceUrl} target="_blank" rel="noreferrer" className="text-xs underline">{s.asset.author} · {s.asset.license}</a>}
          <div className="flex flex-wrap gap-3 text-sm">
            <label>Sekonda <input className="w-20 rounded border bg-background px-2" type="number" min={1} max={VIDEO_MAX_SECONDS-total+s.duration} value={s.duration} onChange={e=>edit(s.id,{duration:Math.min(VIDEO_MAX_SECONDS-total+s.duration,Number(e.target.value))})}/></label>
            {(s.asset?.kind==="video"||s.upload)&&<label>Fillimi (sek.) <input className="w-20 rounded border bg-background px-2" type="number" min={0} step={0.1} value={s.start} onChange={e=>edit(s.id,{start:Number(e.target.value)})}/></label>}
          </div>
          <label className="block text-sm">Titër <input className="w-full rounded border bg-background px-2 py-1" value={s.caption} maxLength={500} onChange={e=>edit(s.id,{caption:e.target.value})}/></label>
        </li>)}
      </ol>
      <button type="button" disabled={!scenes.length} className="rounded bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-40" onClick={()=>void start()}>Eksporto video pa logo{voice?" me zë":""}</button>
    </fieldset>
    {busy&&<div className="space-y-1 text-sm" role="status">
      <p>Eksporti mund të zgjasë. Mbaje këtë skedë të hapur.</p>
      <progress aria-label="Progresi i eksportit" value={progress??0} max={1}/>
      <button type="button" className="ml-3 underline" onClick={()=>{controller.current?.abort();controller.current=null;setProgress(null);}}>Ndalo</button>
    </div>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {output&&<div className="space-y-2">
      <video src={output.url} controls className="max-h-[360px] w-full rounded bg-black" aria-label="Parapamja e eksportit"/>
      <div className="flex flex-wrap gap-3 text-sm">
        <a download={`leah-montazh.${output.extension}`} href={output.url} className="underline">Shkarko {output.extension.toUpperCase()}</a>
        {output.credits&&<button type="button" onClick={downloadCredits} className="underline">Shkarko autorët dhe licencat</button>}
      </div>
      {output.credits&&<p className="text-xs text-muted-foreground">Shpërndaje listën e burimeve me videon dhe respekto kushtet BY-SA kur zbatohen.</p>}
    </div>}
  </section>;
}
