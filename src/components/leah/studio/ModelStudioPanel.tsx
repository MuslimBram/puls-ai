import { useMemo, useState } from "react";
import { gltfForScene, mesh, part, radians, rgb, rotate, sceneForBrief, sceneFrom, shapes, type SceneObject, type Shape, type V3 } from "./modelStudio";
import { useTr } from "@/lib/uiSq";

type Props = {value:Record<string,unknown>;onChange:(value:Record<string,unknown>)=>void;brief?:string};
function Viewport({objects,angle,tilt}:{objects:SceneObject[];angle:number;tilt:number}){
  const tr = useTr();
  const triangles=useMemo(()=>{
    const all:{points:string;z:number;color:string;stroke:string}[]=[];
    for(const o of objects){
      const {positions,indices}=mesh(o.shape);
      const p:V3[]=[];
      for(let i=0;i<positions.length;i+=3) {
        const point=rotate([positions[i]*o.scale[0],positions[i+1]*o.scale[1],positions[i+2]*o.scale[2]],radians(o.rotation));
        p.push(rotate(point.map((v,j)=>v+o.position[j]) as V3,[tilt,angle,0]));
      }
      for(let i=0;i<indices.length;i+=3){
        const [a,b,c]=indices.slice(i,i+3).map(j=>p[j]);
        const normal=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
        const shade=normal>0?.94:.63;
        const color='rgb('+rgb(o.color).map(v=>Math.round(v*255*shade)).join(',')+')';
        all.push({points:[a,b,c].map(([x,y])=>x+','+(-y)).join(' '),z:(a[2]+b[2]+c[2])/3,color,stroke:color});
      }
    }
    return all.sort((a,b)=>a.z-b.z);
  },[objects,angle,tilt]);
  const bounds=useMemo(()=>{
    const size=Math.max(2.3,...objects.flatMap(o=>[Math.abs(o.position[0])+Math.max(...o.scale),Math.abs(o.position[1])+Math.max(...o.scale),Math.abs(o.position[2])+Math.max(...o.scale)]));
    return [-size,-size,size*2,size*2].join(" ");
  },[objects]);
  return <svg role="img" aria-label={tr("3D model view")} viewBox={bounds} className="h-64 w-full touch-none rounded border border-border bg-slate-950">
    <path d="M -100 0 H 100 M 0 -100 V 100" stroke="#475569" strokeWidth=".016"/>
    {triangles.map((t,i)=><polygon key={i} points={t.points} fill={t.color} stroke={t.stroke} strokeWidth=".005"/>)}
  </svg>;
}
export function ModelStudioPanel({value,onChange,brief}:Props){
  const tr = useTr();
  const objects=useMemo(()=>sceneFrom(value.modelScene),[value.modelScene]);
  const [angle,setAngle]=useState(.6),[tilt,setTilt]=useState(.32),[index,setIndex]=useState(0);
  const selected=objects[index];
  const save=(next:SceneObject[])=>onChange({...value,modelScene:{objects:next}});
  const update=(patch:Partial<SceneObject>)=>save(objects.map((o,i)=>i===index?{...o,...patch}:o));
  const exportScene=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(gltfForScene(objects),null,2)],{type:"model/gltf+json"}));
    const a=document.createElement("a");a.href=url;a.download="leah-model.gltf";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const cls="rounded border border-border bg-background p-1.5 text-sm";
  return <section aria-label={tr("3D Studio")} className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <button type="button" className={cls} title={objects.length?tr("Replaces the current model with the sketch from the description."):undefined} onClick={()=>{if(objects.length&&!window.confirm(tr("Replace the current model with the new sketch?")))return; setIndex(0);save(sceneForBrief(brief??""));}}>{objects.length?tr("Recreate the sketch from the description"):tr("Create from the description")}</button>
      <button type="button" className={cls} disabled={objects.length>=32} onClick={()=>{setIndex(objects.length);save([...objects,part("box",tr("Object")+" "+(objects.length+1),"#5b8def")]);}}>{tr("Add object")}</button>
      <button type="button" className={cls} disabled={!objects.length} onClick={exportScene}>{tr("Download glTF")}</button>
    </div>
    <p className="text-xs text-muted-foreground">{tr("A 3D sketch with editable shapes. The descriptions “house”, “tree” and “robot” create multi-part models; this is not modelling from photos.")}</p>
    <Viewport objects={objects} angle={angle} tilt={tilt}/>
    <div className="flex flex-wrap gap-3">
      <label className="text-xs">{tr("View rotation")} <input type="range" min={-3.14} max={3.14} step={.01} value={angle} onChange={e=>setAngle(Number(e.target.value))}/></label>
      <label className="text-xs">{tr("View tilt")} <input type="range" min={-1.5} max={1.5} step={.01} value={tilt} onChange={e=>setTilt(Number(e.target.value))}/></label>
    </div>
    {!!objects.length&&<label className="flex flex-col gap-1 text-xs">{tr("Part")} <select value={index} className={cls} onChange={e=>setIndex(Number(e.target.value))}>{objects.map((o,i)=><option key={i} value={i}>{o.name}</option>)}</select></label>}
    {selected&&<div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <label className="text-xs">{tr("Name")} <input className={cls} maxLength={60} value={selected.name} onChange={e=>update({name:e.target.value})}/></label>
        <label className="text-xs">{tr("Shape")} <select className={cls} value={selected.shape} onChange={e=>update({shape:e.target.value as Shape})}>{shapes.map((s,i)=><option key={s} value={s}>{["Kuti",tr("Sphere"),tr("Cylinder"),"Kon",tr("Ring")][i]}</option>)}</select></label>
        <label className="text-xs">{tr("Colour")} <input type="color" value={selected.color} onChange={e=>update({color:e.target.value})}/></label>
      </div>
      {(["position","scale","rotation"] as const).map((key,i)=><fieldset className="flex flex-wrap gap-2" key={key}><legend className="text-xs">{["Pozicioni",tr("Size"),tr("Rotation (degrees)")][i]}</legend>
        {selected[key].map((n,axis)=><label key={axis} className="text-xs">{["X","Y","Z"][axis]} <input className={cls+" w-20"} type="number" min={[-25,.05,-360][i]} max={[25,12,360][i]} step={[.1,.05,5][i]} value={n} onChange={e=>{const val=e.currentTarget.valueAsNumber;if(Number.isFinite(val)){const vector=[...selected[key]] as V3;vector[axis]=val;update({[key]:vector});}}}/></label>)}
      </fieldset>)}
      <button type="button" className={cls} onClick={()=>{setIndex(Math.max(0,index-1));save(objects.filter((_,i)=>i!==index));}}>{tr("Remove part")}</button>
    </div>}
  </section>;
}
