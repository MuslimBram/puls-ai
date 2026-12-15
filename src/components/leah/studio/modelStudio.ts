export type V3 = [number, number, number];
export const shapes = ["box", "sphere", "cylinder", "cone", "torus"] as const;
export type Shape = typeof shapes[number];
export type SceneObject = {name:string; shape:Shape; color:string; position:V3; scale:V3; rotation:V3};
const vectors = (v:unknown, fallback:V3, min:number,max:number):V3 => fallback.map((d,i)=> {
  const n = Array.isArray(v) ? v[i] : null;
  return typeof n === "number" && Number.isFinite(n) ? Math.min(max,Math.max(min,n)) : d;
}) as V3;
export function sceneFrom(raw:unknown):SceneObject[] {
  const items = (raw as {objects?: unknown})?.objects;
  if (!Array.isArray(items)) return [];
  return items.slice(0,32).flatMap((v):SceneObject[] => v && typeof v === "object" && shapes.includes(v.shape) ? [{
    name:typeof v.name === "string" ? v.name.trim().slice(0,60) || v.shape : v.shape,
    shape:v.shape,color:typeof v.color === "string" && /^#[a-f0-9]{6}$/i.test(v.color)?v.color:"#5b8def",
    position:vectors(v.position,[0,0,0],-25,25),scale:vectors(v.scale,[1,1,1],0.05,12),
    rotation:vectors(v.rotation,[0,0,0],-360,360),
  }] : []);
}
export const part = (shape:Shape,name:string,color:string,position:V3=[0,0,0],scale:V3=[1,1,1],rotation:V3=[0,0,0]):SceneObject => ({shape,name,color,position,scale,rotation});
export function sceneForBrief(brief:string):SceneObject[] {
  const q=brief.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
  if (/shtepi|house|cabin/.test(q)) return [part("box","Muret","#f3ddbd",[0,0.75,0],[2,1.5,1.8]),part("cone","Çatia","#ae5142",[0,1.95,0],[2.6,1.2,2.4]),part("box","Dera","#574132",[0,0.4,0.91],[0.45,0.8,0.06])];
  if (/peme|tree/.test(q)) return [part("cylinder","Trungu","#795437",[0,0.65,0],[0.28,1.3,0.28]),part("sphere","Kurora","#4f975a",[0,1.55,0],[1.65,1.5,1.65])];
  if (/robot/.test(q)) return [part("box","Trupi","#436aa0",[0,1,0],[1,1.1,0.6]),part("sphere","Koka","#acd9f5",[0,1.92,0],[0.85,0.65,0.7]),...[-1,1].flatMap(i=>[part("box","Këmba","#405670",[i*0.28,0.3,0],[0.35,0.7,0.42]),part("cylinder","Krahu","#637da1",[i*0.66,1,0],[0.23,0.85,0.23],[0,0,i*14])])];
  const shape=shapes.find(s=>q.includes(s)) ?? (/sfere|top/.test(q)?"sphere":/kone/.test(q)?"cone":/cilinder/.test(q)?"cylinder":/unaz/.test(q)?"torus":"box");
  return [part(shape, normalizeName(brief), q.includes("kuq") || q.includes("red") ? "#d95757" : q.includes("gjelb") || q.includes("green")?"#4f975a":"#5b8def")];
}
function normalizeName(s:string) {return s.trim().slice(0,60) || "Objekti";}
export function mesh(shape:Shape):{positions:number[];indices:number[]} {
  if (shape === "box") return {positions:[-.5,-.5,-.5,.5,-.5,-.5,.5,.5,-.5,-.5,.5,-.5,-.5,-.5,.5,.5,-.5,.5,.5,.5,.5,-.5,.5,.5],indices:[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5]};
  const positions:number[]=[]; const indices:number[]=[];
  const slices=24, rings=shape==="sphere"||shape==="torus"?16:3;
  for(let y=0;y<=rings;y++) for(let x=0;x<=slices;x++){
    const u=x/slices*2*Math.PI,v=y/rings;
    let radius=.5, height=v-.5;
    if(shape==="sphere"){radius=.5*Math.sin(v*Math.PI);height=-.5*Math.cos(v*Math.PI);}
    else if(shape==="torus"){radius=.36+.14*Math.cos(v*2*Math.PI);height=.14*Math.sin(v*2*Math.PI);}
    else {radius=y===0||y===rings?0:shape==="cone"&&y===2?0:.5;height=y<=1?-.5:.5;}
    positions.push(radius*Math.cos(u),height,radius*Math.sin(u));
    if(y<rings&&x<slices){const a=y*(slices+1)+x,b=a+slices+1;indices.push(a,b,a+1,b,b+1,a+1);}
  }
  return {positions,indices};
}
export function rgb(hex:string):V3 {return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255) as V3;}
export function rotate(p:V3,[x,y,z]:V3):V3 {
  let [a,b,c]=p;
  [b,c]=[b*Math.cos(x)-c*Math.sin(x),b*Math.sin(x)+c*Math.cos(x)];
  [a,c]=[a*Math.cos(y)+c*Math.sin(y),-a*Math.sin(y)+c*Math.cos(y)];
  return [a*Math.cos(z)-b*Math.sin(z),a*Math.sin(z)+b*Math.cos(z),c];
}
export const radians = (degrees:V3) => degrees.map(v=>v*Math.PI/180) as V3;
export function gltfForScene(objects:SceneObject[]):object {
  const bytes:number[]=[];
  const bufferViews:{buffer:number;byteOffset:number;byteLength:number;target:number}[]=[];
  const accessors:object[]=[];
  function add(values:number[], indices:boolean, bounds:object={}) {
    while(bytes.length%4)bytes.push(0);
    const offset=bytes.length;
    const data=new DataView(new ArrayBuffer(values.length*(indices?2:4)));
    values.forEach((v,i)=>indices?data.setUint16(i*2,v,true):data.setFloat32(i*4,v,true));
    bytes.push(...new Uint8Array(data.buffer));
    const bufferView=bufferViews.push({buffer:0,byteOffset:offset,byteLength:data.byteLength,target:indices?34963:34962})-1;
    return accessors.push({bufferView,componentType:indices?5123:5126,count:indices?values.length:values.length/3,type:indices?"SCALAR":"VEC3",...bounds})-1;
  }
  const meshes=objects.map((o,i)=>{
    const {positions,indices}=mesh(o.shape);
    const axes=[0,1,2].map(j=>positions.filter((_,k)=>k%3===j));
    return {primitives:[{attributes:{POSITION:add(positions,false,{min:axes.map(a=>Math.min(...a)),max:axes.map(a=>Math.max(...a))})},indices:add(indices,true),material:i}]};
  });
  const nodes=objects.map((o,mesh)=>{
    const [x,y,z]=radians(o.rotation).map(v=>v/2);
    const [a,b,c]=[Math.sin(x),Math.sin(y),Math.sin(z)],[d,e,f]=[Math.cos(x),Math.cos(y),Math.cos(z)];
    return {mesh,name:o.name,translation:o.position,scale:o.scale,rotation:[a*e*f-d*b*c,d*b*f+a*e*c,d*e*c-a*b*f,d*e*f+a*b*c]};
  });
  const materials=objects.map(o=>({name:o.name,doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[...rgb(o.color),1],metallicFactor:0,roughnessFactor:.72}}));
  let binary=""; for(const b of bytes)binary+=String.fromCharCode(b);
  return {asset:{version:"2.0",generator:"Pulse AI LEAH Studio"},scene:0,scenes:[{nodes:nodes.map((_,i)=>i)}],nodes,meshes,materials,bufferViews,accessors,buffers:[{byteLength:bytes.length,uri:"data:application/octet-stream;base64,"+btoa(binary)}]};
}
