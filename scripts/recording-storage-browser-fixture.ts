// Browser-only regression entry, bundled by CI, not shipped in the APK.
import { RecordingChunkSpool, RECORDING_COPY_BLOCK_BYTES } from "../src/lib/recording-chunk-spool";
import { saveRecordedClip, assertSavedClipsReadable, readPersistedClip, type RecordedClip } from "../src/lib/clip-persistence";
import { startDualRecording } from "../src/lib/dual-live-recording";
import { verifyDecodedVideoBlob } from "../src/lib/clip-playback";
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const mime="video/webm;codecs=vp8,opus";
function expect(condition:unknown,message:string):asserts condition {if(!condition)throw new Error(message);}
async function hash(blob:Blob){
 const data=new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()));
 return Array.from(data,v=>v.toString(16).padStart(2,"0")).join("");
}
function camera(id:string,width:number,color:string) {
 const canvas=document.createElement("canvas");canvas.width=width;canvas.height=120;
 const ctx=canvas.getContext("2d")!;
 let frame=0;
 const draw=()=>{ctx.fillStyle=color;ctx.fillRect(0,0,width,120);ctx.fillStyle="white";ctx.fillRect(frame++%width,5,18,28);ctx.fillText(String(frame),10,70);};
 draw();
 const stream=canvas.captureStream(24),track=stream.getVideoTracks()[0]!;
 // Synthetic device identities only. Real independent streams and encoders.
 const settings=track.getSettings.bind(track);
 Object.defineProperty(track,"getSettings",{value:()=>({...settings(),deviceId:id})});
 const timer=setInterval(draw,40);
 return {stream,close:()=>{clearInterval(timer);stream.getTracks().forEach(t=>t.stop());}};
}
function withAudio(stream:MediaStream){
 const ctx=new AudioContext();const oscillator=ctx.createOscillator(),gain=ctx.createGain(),out=ctx.createMediaStreamDestination();
 oscillator.frequency.value=440;gain.gain.value=.12;oscillator.connect(gain);gain.connect(out);oscillator.start();
 return {stream:new MediaStream([...stream.getVideoTracks(),...out.stream.getAudioTracks()]),ready:ctx.resume(),
  close:async()=>{oscillator.stop();out.stream.getTracks().forEach(t=>t.stop());await ctx.close();}};
}
export async function recordStorageFixtures(){
 expect(MediaRecorder.isTypeSupported(mime),"VP8/Opus fixture unsupported");
 expect(typeof navigator.storage.getDirectory==="function","OPFS unavailable in real browser");
 const root=await navigator.storage.getDirectory();
 const small=new RecordingChunkSpool("ci-single-storage"),large=new RecordingChunkSpool("ci-large-storage");
 const first=camera("ci-camera-one",160,"#e00000"),audio=withAudio(first.stream);
 const clipIds:string[]=[];
 try{
  await audio.ready;
  const rec=new MediaRecorder(audio.stream,{mimeType:mime});
  rec.ondataavailable=e=>small.append(e.data);
  const ended=new Promise<void>((resolve,reject)=>{rec.onstop=()=>resolve();rec.onerror=()=>reject(Error("single recorder failed"));});
  rec.start(250);await wait(1600);rec.stop();await ended;
  const blob=await small.finish(mime);
  const clip:RecordedClip={id:"ci-single",createdAt:1,camera:1,mode:"video",profile:"standard",playbackRate:1,blob};
  const expected=await hash(blob);
  await saveRecordedClip(clip);await small.clearAfterSave();await assertSavedClipsReadable([clip]);
  expect(await hash((await readPersistedClip(clip.id)).blob)===expected,"single bytes changed after cleanup");
  clipIds.push(clip.id);
  const bytes=new Uint8Array(RECORDING_COPY_BLOCK_BYTES*2+17);
  for(let n=0;n<bytes.length;n++)bytes[n]=n%251;
  large.append(new Blob([bytes]));const largeBlob=await large.finish("video/webm");
  const largeClip={...clip,id:"ci-large",blob:largeBlob};
  const largeHash=await hash(new Blob([bytes]));
  await saveRecordedClip(largeClip);await large.clearAfterSave();await assertSavedClipsReadable([largeClip]);
  expect(await hash((await readPersistedClip(largeClip.id)).blob)===largeHash,"large bytes changed after cleanup");
  for(const name of ["multicam-recording-ci-single-storage.part","multicam-recording-ci-large-storage.part"]){
   let absent=false;try{await root.getFileHandle(name);}catch(error){absent=(error as DOMException).name==="NotFoundError";}
   expect(absent,"temporary OPFS source was not removed: "+name);
  }
  const second=camera("ci-camera-two",192,"#0000e0");
  try{
   let started=false;
   const pair=startDualRecording(audio.stream,second.stream,()=>{started=true;});
   await wait(1800);pair.stop();const result=await pair.done;
   expect(started&&result.paired&&result.savedIds.length===2,"dual recording failed: "+result.message);
   const records=await Promise.all(result.savedIds.map(readPersistedClip));
   expect(records[0]?.cameraDeviceId==="ci-camera-one"&&records[1]?.cameraDeviceId==="ci-camera-two","wrong camera identity");
   expect(records[0]?.captureGroupId===records[1]?.captureGroupId,"wrong capture group");
   clipIds.push(...result.savedIds);
   const digests=await Promise.all(records.map(r=>hash(r.blob)));
   expect(digests[0]!==digests[1],"duplicated camera content");
   return {singleHash:expected,largeHash,clipIds,digests};
  }finally{second.close();}
 }finally{first.close();await audio.close();}
}
export async function verifyReloadedFixtures(evidence:Awaited<ReturnType<typeof recordStorageFixtures>>){
 const [singleId,firstId,secondId]=evidence.clipIds;
 expect(singleId&&firstId&&secondId,"missing recording IDs");
 const single=await readPersistedClip(singleId),one=await readPersistedClip(firstId),two=await readPersistedClip(secondId);
 expect(await hash(single.blob)===evidence.singleHash,"single file unreadable after reload");
 expect(await hash((await readPersistedClip("ci-large")).blob)===evidence.largeHash,"large file unreadable after reload");
 expect(await hash(one.blob)===evidence.digests[0]&&await hash(two.blob)===evidence.digests[1],"dual files unreadable after reload");
 const decoded=await Promise.all([single,one,two].map(r=>verifyDecodedVideoBlob(r.blob)));
 expect(decoded[0]?.width===160&&decoded[1]?.width===160&&decoded[2]?.width===192,"decoded camera dimensions differ");
 const ctx=new AudioContext();
 try{
  const buffer=await ctx.decodeAudioData(await single.blob.arrayBuffer());
  expect(buffer.length>0&&buffer.getChannelData(0).some(value=>Math.abs(value)>.001),"recorded audio did not decode");
 }finally{await ctx.close();}
 return [];
}
