/** WebView and Camera2 enumeration finish out of order after fold, hotplug,
 * permission prompts or Activity recreation. Only the latest discovery may
 * replace visible camera candidates or native lens descriptions.
 */
export class CameraDiscoveryEpoch {
  private revision = 0;
  begin(): number { return ++this.revision; }
  valid(revision: number): boolean { return revision === this.revision; }
  invalidate(): void { this.revision++; }
}

/** One current discovery plus at most one trailing refresh. A new event
 * invalidates the in-flight result immediately, even before the next read. */
export function createCameraDiscoveryQueue<T>(read:()=>Promise<T>,apply:(value:T)=>void,failed:(error:unknown)=>void){
 let disposed=false,running=false,dirty=false;
 const epoch=new CameraDiscoveryEpoch();
 const refresh=()=>{
  if(disposed)return;
  epoch.invalidate();dirty=true;
  if(running)return;
  running=true;
  void (async()=>{
   try{
    while(!disposed&&dirty){
     dirty=false;
     const revision=epoch.begin();
     try{
      const result=await read();
      if(!disposed&&epoch.valid(revision))apply(result);
     }catch(error){if(!disposed&&epoch.valid(revision))failed(error);}
    }
   }finally{running=false;}
  })();
 };
 return {refresh,dispose:()=>{disposed=true;dirty=false;epoch.invalidate();}};
}
