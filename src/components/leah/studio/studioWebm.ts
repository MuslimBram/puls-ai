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
export function webmOutput(chunks:{timestamp:number;type:EncodedVideoChunkType;data:Part}[], width:number,height:number,durationMs:number) {
  const header=element(0x1a45dfa3,
    ...element(0x4286,uint(1)),...element(0x42f7,uint(1)),...element(0x42f2,uint(4)),...element(0x42f3,uint(8)),
    ...element(0x4282,str("webm")),...element(0x4287,uint(4)),...element(0x4285,uint(2)));
  const duration=new Uint8Array(8);new DataView(duration.buffer).setFloat64(0,durationMs);
  const info=element(0x1549a966,...element(0x2ad7b1,uint(1000000)),
    ...element(0x4d80,str("LEAH")),...element(0x5741,str("LEAH")),...element(0x4489,duration));
  const track=element(0x1654ae6b,...element(0xae,...element(0xd7,uint(1)),...element(0x73c5,uint(1)),
    ...element(0x83,uint(1)),...element(0x86,str("V_VP8")),
    ...element(0xe0,...element(0xb0,uint(width)),...element(0xba,uint(height)))));
  const clusters:Part[]=[];
  let time=0, blocks:Part[]=[];
  function flush(){
    if(blocks.length) clusters.push(...element(0x1f43b675,...element(0xe7,uint(time)),...blocks));
    blocks=[];
  }
  for(const chunk of chunks){
    const ms=Math.round(chunk.timestamp/1000);
    if(!blocks.length || (chunk.type==="key"&&ms-time>=1000)){flush();time=ms;}
    const offset=ms-time;
    blocks.push(...element(0xa3,bytes(0x81,offset>>8,offset&255,chunk.type==="key"?0x80:0),chunk.data));
  }
  flush();
  return new Blob([...header,...element(0x18538067,...info,...track,...clusters)],{type:"video/webm"});
}
