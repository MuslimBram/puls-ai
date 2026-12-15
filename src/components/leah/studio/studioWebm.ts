// Minimal VP8 WebM muxer for a single video track. Exact timeline timestamps
// come from WebCodecs instead of the browser's MediaRecorder wall clock.
const bytes=(...b:number[])=>new Uint8Array(b);
const str=(s:string)=>new TextEncoder().encode(s);
function uint(n:number){
  const out:number[]=[];
  do{out.unshift(n%256);n=Math.floor(n/256);}while(n>0);
  return bytes(...out);
}
function vint(n:number){
  let length=1;
  while(n>=2**(7*length)-1) length++;
  const raw=new Uint8Array(length);
  for(let i=length-1;i>=0;i--){raw[i]=n%256;n=Math.floor(n/256);}
  raw[0]|=1<<(8-length);
  return raw;
}
type Part=Uint8Array<ArrayBuffer>;
function element(id:number,...content:Part[]):Part[]{
  return [uint(id),vint(content.reduce((sum,c)=>sum+c.byteLength,0)),...content];
}
export type WebmAudio={packets:{timestamp:number;data:Part}[];sampleRate:number;channels:number};
function opusHead(channels:number,sampleRate:number){
  const out=new Uint8Array(19);
  out.set(str("OpusHead"),0);out[8]=1;out[9]=channels;
  new DataView(out.buffer).setUint16(10,312,true);new DataView(out.buffer).setUint32(12,sampleRate,true);
  return out;
}
const float64=(n:number)=>{const b=new Uint8Array(8);new DataView(b.buffer).setFloat64(0,n);return b;};
export function webmOutput(chunks:{timestamp:number;type:EncodedVideoChunkType;data:Part}[], width:number,height:number,durationMs:number, audio?:WebmAudio) {
  const header=element(0x1a45dfa3,
    ...element(0x4286,uint(1)),...element(0x42f7,uint(1)),...element(0x42f2,uint(4)),...element(0x42f3,uint(8)),
    ...element(0x4282,str("webm")),...element(0x4287,uint(4)),...element(0x4285,uint(2)));
  const duration=new Uint8Array(8);new DataView(duration.buffer).setFloat64(0,durationMs);
  const info=element(0x1549a966,...element(0x2ad7b1,uint(1000000)),
    ...element(0x4d80,str("LEAH")),...element(0x5741,str("LEAH")),...element(0x4489,duration));
  const track=element(0x1654ae6b,...element(0xae,...element(0xd7,uint(1)),...element(0x73c5,uint(1)),
    ...element(0x83,uint(1)),...element(0x86,str("V_VP8")),
    ...element(0xe0,...element(0xb0,uint(width)),...element(0xba,uint(height)))),
    ...(audio?element(0xae,...element(0xd7,uint(2)),...element(0x73c5,uint(2)),...element(0x83,uint(2)),...element(0x86,str("A_OPUS")),
      ...element(0x63a2,opusHead(audio.channels,audio.sampleRate)),...element(0x56aa,uint(6500000)),...element(0x56bb,uint(80000000)),
      ...element(0xe1,...element(0xb5,float64(audio.sampleRate)),...element(0x9f,uint(audio.channels)))):[]));
  const clusters:Part[]=[];
  let time=0, blocks:Part[]=[];
  function flush(){
    if(blocks.length) clusters.push(...element(0x1f43b675,...element(0xe7,uint(time)),...blocks));
    blocks=[];
  }
  // Video and voice blocks go into the clusters in time order.
  const items=[
    ...chunks.map(c=>({track:1,ms:Math.round(c.timestamp/1000),key:c.type==="key",data:c.data})),
    ...(audio?audio.packets.map(a=>({track:2,ms:Math.round(a.timestamp/1000),key:true,data:a.data})):[]),
  ].sort((a,b)=>a.ms-b.ms||a.track-b.track);
  for(const item of items){
    if(!blocks.length || (item.track===1&&item.key&&item.ms-time>=1000)){flush();time=item.ms;}
    const offset=item.ms-time;
    blocks.push(...element(0xa3,bytes(0x80|item.track,offset>>8,offset&255,item.key?0x80:0),item.data));
  }
  flush();
  return new Blob([...header,...element(0x18538067,...info,...track,...clusters)],{type:"video/webm"});
}
