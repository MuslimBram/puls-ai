import { getVideoFile } from "./studioVideoFiles";
import { webmOutput, type WebmAudio } from "./studioWebm";
export const VIDEO_MAX_SECONDS = 300;
export type VideoAsset = { id:string; kind:"image"|"video"; title:string; url:string; sourceUrl:string; author:string; license:string; licenseUrl:string; thumbnailUrl?:string };
export type Scene = { id:string; duration:number; start:number; caption:string; asset?:VideoAsset; upload?:{id:string;name:string} };

const patterns: Record<string, RegExp> = {
  "creativecommons.org": /^\/(?:licenses\/(?:by|by-sa)\/(?:[1-4]\.0|2\.5)|publicdomain\/(?:zero|mark)\/1\.0)\/?$/,
};
function web(value: unknown) {
  try { const u = new URL(String(value)); return u.protocol === "https:" && !u.port && !u.username && !u.password ? u : null; } catch { return null; }
}
export function permittedAsset(asset: unknown): asset is VideoAsset {
  if (!asset || typeof asset !== "object") return false;
  const a = asset as VideoAsset;
  const f = web(a.url), source = web(a.sourceUrl), license = web(a.licenseUrl);
  return Boolean((a.kind === "image" || a.kind === "video")
    && [a.id,a.title,a.author,a.license].every(x => typeof x === "string" && x.length > 0 && x.length < 1000)
    && [a.url,a.sourceUrl,a.licenseUrl].every(x => typeof x === "string" && x.length < 2500)
    && f?.hostname === "upload.wikimedia.org" && f.pathname.startsWith("/wikipedia/commons/")
    && source?.hostname === "commons.wikimedia.org" && source.pathname.startsWith("/wiki/File:")
    && license && patterns[license.hostname]?.test(license.pathname));
}

export function normalizeScenes(input:unknown):Scene[] {
  let remaining = VIDEO_MAX_SECONDS;
  const scenes: Scene[] = [];
  if (!Array.isArray(input)) return scenes;
  for (const s of input.slice(0,100)) {
    if (!s || typeof s !== "object" || remaining < 1
      || typeof s.id !== "string" || !s.id || scenes.some(x => x.id === s.id)
      || (s.asset != null && !permittedAsset(s.asset))
      || (s.upload != null && (!/^[0-9a-f-]{36}$/.test(s.upload.id) || typeof s.upload.name !== "string"))
      || (s.asset && s.upload)) continue;
    const duration = Math.min(remaining, Math.max(1, Math.round(Number(s.duration) || 1)));
    scenes.push({ id:s.id.slice(0,100), duration, start:Math.min(3600, Math.max(0, Number(s.start) || 0)),
      caption:typeof s.caption === "string" ? s.caption.slice(0,500) : "",
      ...(s.asset && {asset:s.asset}), ...(s.upload && {upload:{id:s.upload.id,name:s.upload.name.slice(0,200)}}) });
    remaining -= duration;
  }
  return scenes;
}
export function videoCredits(scenes:Scene[]) {
  const assets = new Map<string,VideoAsset>();
  for (const {asset} of scenes) if (asset) assets.set(asset.sourceUrl,asset);
  return [...assets.values()].map(a => [a.title,a.author,a.sourceUrl,`${a.license}: ${a.licenseUrl}`,"Ndryshime: prerje, përshtatje në kornizë, montazh dhe/ose titra."].join("\n")).join("\n\n");
}

function waitFor(element: HTMLVideoElement, event:string, message:string, signal:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    const cleanup = () => { clearTimeout(timer); element.removeEventListener(event,ok); element.removeEventListener("error",fail); signal.removeEventListener("abort",stop); };
    const ok = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error(message)); };
    const stop = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(fail,20000);
    element.addEventListener(event,ok,{once:true});
    element.addEventListener("error",fail,{once:true});
    signal.addEventListener("abort",stop,{once:true});
    if(signal.aborted) stop();
  });
}

async function prepare(scene:Scene, signal:AbortSignal) {
  const a = scene.asset;
  if (!a && !scene.upload) return null;
  if (a && !permittedAsset(a)) throw new Error("Burim ose licencë e pambështetur.");
  const err = `Materiali nuk mund të lexohet nga shfletuesi: ${a?.title ?? scene.upload?.name}`;
  if (a?.kind === "video" || scene.upload) {
    const file=scene.upload ? await getVideoFile(scene.upload.id) : null;
    if(scene.upload && !file) throw new Error("Videoja lokale mungon në këtë shfletues. Ngarkoje sërish.");
    const localUrl=file ? URL.createObjectURL(file) : "";
    const el = document.createElement("video");
    if(!localUrl) el.crossOrigin = "anonymous"; el.preload = "auto"; el.muted = true; el.playsInline = true;
    try {
      const ready = waitFor(el,"loadeddata",err,signal);
      el.src = localUrl || a!.url;
      await ready;
      if (el.duration + .03 < scene.start + scene.duration) throw new Error(`Klipi «${a?.title ?? scene.upload?.name}» nuk ka aq sekonda. Shkurtoje ose ndrysho fillimin.`);
      if(scene.start>0) {
        const seeked=waitFor(el,"seeked",err,signal);
        el.currentTime=scene.start;
        await seeked;
      }
      return el;
    } catch (e) { el.removeAttribute("src"); el.load(); if(localUrl) URL.revokeObjectURL(localUrl); throw e; }
  }
  return await new Promise<HTMLImageElement>((resolve,reject)=>{
    const img = new Image(); img.crossOrigin = "anonymous";
    const done = (err?:unknown) => { clearTimeout(timer); signal.removeEventListener("abort",stop); img.onload=null; img.onerror=null; if(err){ img.src=""; reject(err); } else resolve(img); };
    const stop = () => done(signal.reason);
    const timer = setTimeout(()=>done(new Error(err)),20000);
    signal.addEventListener("abort",stop,{once:true});
    if(signal.aborted) { stop(); return; }
    img.onload=()=>done(); img.onerror=()=>done(new Error(err)); img.src=a!.url;
  });
}

function draw(ctx:CanvasRenderingContext2D, scene:Scene, media:HTMLImageElement|HTMLVideoElement|null) {
  const {width:w,height:h} = ctx.canvas;
  ctx.fillStyle=media?"#101018":"#00ff00"; ctx.fillRect(0,0,w,h);
  if (media) {
    const [mw,mh] = media instanceof HTMLVideoElement?[media.videoWidth,media.videoHeight]:[media.naturalWidth,media.naturalHeight];
    const scale=Math.min(w/mw,h/mh);
    ctx.drawImage(media,(w-mw*scale)/2,(h-mh*scale)/2,mw*scale,mh*scale);
  }
  const caption = scene.caption.trim();
  if (!caption) return;
  const lines:string[] = [];
  let line="";
  ctx.font="bold 36px sans-serif";
  for(const word of caption.split(/\s+/)) {
    if (line && ctx.measureText(line+" "+word).width>w-120) { lines.push(line); line=word; }
    else line = line ? line+" "+word : word;
  }
  if(line) lines.push(line);
  const visible=lines.slice(0,6);
  ctx.fillStyle="rgba(0,0,0,.78)"; ctx.fillRect(30,h-56-visible.length*48,w-60,visible.length*48+22);
  ctx.fillStyle="#fff"; ctx.textAlign="center"; ctx.textBaseline="middle";
  visible.forEach((t,i)=>ctx.fillText(t,w/2,h-39-(visible.length-i)*48,w-108));
}

/** Seconds of a voice recording (decoded in the browser). */
export async function audioSeconds(blob:Blob):Promise<number> {
  const context=new AudioContext();
  try { return (await context.decodeAudioData(await blob.arrayBuffer())).duration; }
  catch { throw new Error("Audioja nuk mund të lexohet. Provo MP3, WAV, M4A ose OGG."); }
  finally { void context.close(); }
}

/** Scales every scene so the video lasts as long as the voice (at least 1 second per scene, at most 5 minutes). */
export function fitScenesToSeconds(scenes:Scene[], seconds:number):Scene[] {
  if(!scenes.length) return scenes;
  const goal=Math.min(VIDEO_MAX_SECONDS,Math.max(scenes.length,Math.round(seconds)));
  const current=scenes.reduce((sum,s)=>sum+s.duration,0)||1;
  const raw=scenes.map(s=>s.duration*goal/current);
  const base=raw.map(r=>Math.max(1,Math.floor(r)));
  let diff=goal-base.reduce((a,b)=>a+b,0);
  const byRemainder=raw.map((r,i)=>[i,r-Math.floor(r)] as const).sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  for(let guard=0;diff!==0&&guard<10000;guard++){
    const i=diff>0?byRemainder[guard%byRemainder.length]:[...byRemainder].reverse().find(k=>base[k]>1);
    if(i===undefined)break;
    if(diff>0){base[i]++;diff--;}else if(base[i]>1){base[i]--;diff++;}
  }
  return scenes.map((s,i)=>({...s,duration:base[i]}));
}

async function encodeVoice(blob:Blob, seconds:number, signal:AbortSignal):Promise<WebmAudio> {
  if(typeof AudioEncoder==="undefined"||typeof AudioData==="undefined") throw new Error("Shfletuesi nuk e mbështet kodimin e zërit. Përdor Chrome ose Edge të përditësuar.");
  const rate=48000, context=new AudioContext();
  let decoded:AudioBuffer;
  try { decoded=await context.decodeAudioData(await blob.arrayBuffer()); }
  catch { throw new Error("Audioja nuk mund të lexohet. Provo MP3, WAV, M4A ose OGG."); }
  finally { void context.close(); }
  const channels=Math.min(2,decoded.numberOfChannels), frames=Math.ceil(seconds*rate);
  // Rendered to the video's length: a longer voice is cut, a shorter one is followed by silence.
  const offline=new OfflineAudioContext(channels,frames,rate), source=offline.createBufferSource();
  source.buffer=decoded; source.connect(offline.destination); source.start(0);
  const pcm=await offline.startRendering();
  const cfg={codec:"opus",sampleRate:rate,numberOfChannels:channels,bitrate:64000};
  if(!(await AudioEncoder.isConfigSupported(cfg)).supported) throw new Error("Shfletuesi nuk e mbështet kodimin Opus për zërin.");
  const packets:WebmAudio["packets"]=[];
  let fault:DOMException|undefined;
  const encoder=new AudioEncoder({
    output:chunk=>{const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);packets.push({timestamp:chunk.timestamp,data});},
    error:err=>{fault=err;},
  });
  try {
    encoder.configure(cfg);
    for(let offset=0;offset<frames;offset+=960){
      signal.throwIfAborted();
      if(fault) throw fault;
      const n=Math.min(960,frames-offset), data=new Float32Array(n*channels);
      for(let c=0;c<channels;c++) data.set(pcm.getChannelData(c).subarray(offset,offset+n),c*n);
      const chunk=new AudioData({format:"f32-planar",sampleRate:rate,numberOfFrames:n,numberOfChannels:channels,timestamp:Math.round(offset*1e6/rate),data});
      try{encoder.encode(chunk);}finally{chunk.close();}
      if(encoder.encodeQueueSize>40) await new Promise(resolve=>setTimeout(resolve,0));
    }
    await encoder.flush();
  } finally { if(encoder.state!=="closed") encoder.close(); }
  if(!packets.length) throw new Error("Zëri nuk u koduar.");
  return {packets,sampleRate:rate,channels};
}

export async function exportStudioVideo(scenesInput:Scene[], signal:AbortSignal, progress:(fraction:number)=>void, voice?:Blob) {
  const scenes=normalizeScenes(scenesInput);
  if (!scenes.length || scenes.length!==scenesInput.length) throw new Error("Montazhi nuk është i vlefshëm ose shfletuesi nuk e mbështet eksportin.");
  const total=scenes.reduce((sum,s)=>sum+s.duration,0);
  const canvas = document.createElement("canvas"); canvas.width=1280; canvas.height=720;
  const ctx = canvas.getContext("2d", { alpha:false });
  if(!ctx) throw new Error("Shfletuesi nuk krijoi pamjen e videos.");
  const audio=voice?await encodeVoice(voice,total,signal):undefined;
  if (typeof VideoEncoder!=="undefined"&&typeof VideoFrame!=="undefined") {
    const fps=24, cfg={codec:"vp8",width:canvas.width,height:canvas.height,bitrate:2_500_000,framerate:fps};
    if((await VideoEncoder.isConfigSupported(cfg)).supported){
      const packets:Parameters<typeof webmOutput>[0]=[];
      let fault:DOMException|undefined, clock=0;
      const encoder=new VideoEncoder({
        output:chunk=>{const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);packets.push({timestamp:chunk.timestamp,type:chunk.type,data});},
        error:err=>{fault=err;},
      });
      try {
        encoder.configure(cfg);
        for(const scene of scenes) {
          const media=await prepare(scene,signal);
          try {
            for(let frame=0; frame<scene.duration*fps; frame++){
              signal.throwIfAborted();
              if(fault) throw fault;
              if(media instanceof HTMLVideoElement&&frame>0) {
                const seeked=waitFor(media,"seeked","Nuk u lexua një kornizë videoje.",signal);
                media.currentTime=scene.start+frame/fps;
                await seeked;
              }
              draw(ctx,scene,media);
              const timestamp=Math.round(clock*1e6/fps);
              const image=new VideoFrame(canvas,{timestamp,duration:Math.round((clock+1)*1e6/fps)-timestamp});
              try{encoder.encode(image,{keyFrame:clock%fps===0});}finally{image.close();}
              clock++;
              if(encoder.encodeQueueSize>12||clock%fps===0) {
                await encoder.flush();
                progress(clock/(total*fps));
                await new Promise(resolve=>setTimeout(resolve,0));
              }
            }
          }finally{
            if(media instanceof HTMLVideoElement){if(media.src.startsWith("blob:"))URL.revokeObjectURL(media.src);media.removeAttribute("src");media.load();}
          }
        }
        await encoder.flush();
        const blob=webmOutput(packets,canvas.width,canvas.height,total*1000,audio);
        if(!packets.length) throw new Error("Nuk u prodhua asnjë kornizë.");
        progress(1);
        return {blob,extension:"webm"};
      }finally{if(encoder.state!=="closed") encoder.close();}
    }
  }
  throw new Error("Eksporti kërkon një shfletues me WebCodecs VP8, p.sh. Chrome ose Edge të përditësuar.");
}

/** A requested duration controls a rough cut, without inventing missing footage. */
export function targetMontageSeconds(brief: string) {
  const minutes = /\b(\d+)\s*(?:min(?:uta|ute|utes?)?|minute)\b/i.exec(brief);
  const seconds = /\b(\d+)\s*(?:sek(?:onda)?|sec(?:onds?)?)\b/i.exec(brief);
  const duration = (Number(minutes?.[1]) || 0) * 60 + (Number(seconds?.[1]) || 0);
  return Math.max(1, Math.min(VIDEO_MAX_SECONDS, duration || 30));
}

export function roughCut(target: number, assets: VideoAsset[], captions: string[] = []) {
  const seconds = Math.max(0, Math.min(VIDEO_MAX_SECONDS, Math.round(target) || 0));
  const safe = assets.filter(permittedAsset);
  const pictures = safe.filter((a) => a.kind === "image").slice(0, 12);
  const videos = safe.filter((a) => a.kind === "video").slice(0, 6);
  const lineup: VideoAsset[] = [];
  for (let i = 0; i < Math.max(pictures.length, videos.length); i++) {
    if (pictures[i]) lineup.push(pictures[i]);
    if (videos[i]) lineup.push(videos[i]);
  }
  const chosen = lineup.slice(0, Math.max(1, Math.floor(seconds / 3)));
  const withImages = chosen.filter((a) => a.kind === "image").length;
  const imageSeconds = withImages ? Math.max(0, seconds - (chosen.length - withImages) * 3) : 0;
  let imagesIndex = 0, remaining = seconds;
  return chosen.flatMap((asset, index) => {
    const allowance = asset.kind === "video" ? 3
      : Math.floor(imageSeconds / withImages) + (imagesIndex++ < imageSeconds % withImages ? 1 : 0);
    const duration = Math.min(remaining, allowance);
    if (duration < 1) return [];
    remaining -= duration;
    return [{ asset, duration, caption: captions[index] ?? "" }];
  });
}
