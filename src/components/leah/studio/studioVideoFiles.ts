// Local uploads stay in this browser; only the opaque ID is saved in the project.
function db():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("leah-studio-video",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("videos");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
export async function saveVideoFile(file:File) {
  if (!["video/mp4","video/webm","video/ogg","video/quicktime"].includes(file.type) || file.size>150*1024*1024) {
    throw new Error("Zgjidh MP4, WebM, Ogg ose MOV, deri në 150 MB.");
  }
  const id=crypto.randomUUID();
  const store=await db();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=store.transaction("videos","readwrite");
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
      tx.objectStore("videos").put(file,id);
    });
  }finally{store.close();}
  return id;
}
export async function getVideoFile(id:string) {
  const store=await db();
  try{
    return await new Promise<Blob|null>((resolve,reject)=>{
      const req=store.transaction("videos").objectStore("videos").get(id);
      req.onsuccess=()=>resolve(req.result instanceof Blob?req.result:null);
      req.onerror=()=>reject(req.error);
    });
  }finally{store.close();}
}
