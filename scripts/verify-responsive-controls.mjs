// Browser-level smoke test of the BUILT Capacitor app, not a fabricated
// fold or physical Android test. Use existing CI Chrome and Bun only.
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,readFile,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,extname,sep} from "node:path";
const root=resolve(".output/public");
const storageBuild=await Bun.build({entrypoints:["scripts/recording-storage-browser-fixture.ts"],target:"browser",format:"esm",write:false});
if(!storageBuild.success||storageBuild.outputs.length!==1)throw Error("Recording regression bundle failed: "+storageBuild.logs.join("\n"));
const storageFixture=await storageBuild.outputs[0].text();
const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".woff2":"font/woff2",".woff":"font/woff"};
const server=createServer(async(req,res)=>{
 try{
  if(req.url==="/__recording-storage-fixture.js"){res.writeHead(200,{"Content-Type":"text/javascript"});res.end(storageFixture);return;}
  if(req.url==="/__recording-storage-test"){res.writeHead(200,{"Content-Type":"text/html"});res.end("<!doctype html><title>Recording storage regression</title>");return;}
  const path=resolve(root,"."+decodeURIComponent(new URL(req.url,"http://localhost").pathname));
  if(path!==root&&!path.startsWith(root+sep)){res.writeHead(403).end();return;}
  const file=(await stat(path)).isDirectory()?resolve(path,"index.html"):path;
  res.writeHead(200,{"Content-Type":mime[extname(file)]??"application/octet-stream"});
  res.end(await readFile(file));
 }catch{res.writeHead(404).end();}
});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(fn,label,timeout=15000){
 const end=Date.now()+timeout;
 let last;
 while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(100);}
 throw Error(label+(last?": "+last.message:""));
}
let chrome,profile,ws;
async function closeChrome(){
 const child=chrome,dir=profile;
 chrome=undefined;profile=undefined;
 if(child&&child.exitCode===null&&child.signalCode===null){
  const exited=new Promise(resolve=>child.once("close",resolve));
  child.kill();
  await Promise.race([exited,delay(2000)]);
  if(child.exitCode===null&&child.signalCode===null){
   child.kill("SIGKILL");await Promise.race([exited,delay(2000)]);
  }
 }
 if(dir)await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
async function startChrome(){
 // Retry browser startup only, never a failed application assertion.
 // Each attempt owns a clean profile, with bounded startup and stderr.
 for(let attempt=1;attempt<=2;attempt++){
  profile=await mkdtemp(resolve(tmpdir(),"multicam-layout-"));
  chrome=spawn(process.env.CHROME_BIN||"google-chrome",["--headless","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--autoplay-policy=no-user-gesture-required","--no-first-run","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:["ignore","ignore","pipe"]});
  let launchError,stderr="";
  chrome.on("error",e=>{launchError=e;});
  chrome.stderr?.on("data",chunk=>{stderr=(stderr+String(chunk)).slice(-8192);});
  const child=chrome,dir=profile;
  try{
   const deadline=Date.now()+30000;
   while(Date.now()<deadline){
    if(launchError)throw launchError;
    if(child.exitCode!==null||child.signalCode!==null)throw Error("Chrome exited: "+child.exitCode+" / "+child.signalCode);
    const value=await readFile(resolve(dir,"DevToolsActivePort"),"utf8").catch(e=>{if(e.code==="ENOENT")return "";throw e;});
    const port=value.split("\n")[0];
    if(/^\d+$/.test(port)&&Number(port)>0&&Number(port)<=65535)return port;
    await delay(100);
   }
   throw Error("Chrome DevTools startup timed out");
  }catch(error){
   console.warn("Chrome startup attempt "+attempt+"/2: "+error.message+"\n"+stderr);
   await closeChrome();
   if(attempt===2||launchError?.code==="ENOENT")throw error;
  }
 }
 throw Error("Chrome did not start");
}
const pending=new Map();let nextId=0;
function call(method,params={},timeout=10000){
 return new Promise((resolve,reject)=>{
  const id=++nextId;
  const timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout: "+method));},timeout);
  pending.set(id,{resolve,reject,timer});
  ws.send(JSON.stringify({id,method,params}));
 });
}
async function evaluate(expression,timeout=10000){
 const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true},timeout);
 if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
 return r.result.value;
}
async function viewport(width,height){
 await call("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
 await waitFor(()=>evaluate("innerWidth === "+width+" && innerHeight === "+height),"viewport not applied");
}
async function check(label,expression){
 const failures=await evaluate(expression);
 if(!Array.isArray(failures)||failures.length)throw Error(label+": "+JSON.stringify(failures));
 console.log("PASS "+label);
}
try{
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const port=await startChrome();
 const target=await waitFor(async()=>{
  const targets=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
  return targets.find(t=>t.type==="page")?.webSocketDebuggerUrl;
 },"Chrome page unavailable");
 ws=new WebSocket(target);
 await new Promise((r,j)=>{ws.addEventListener("open",r,{once:true});ws.addEventListener("error",j,{once:true});});
 ws.addEventListener("message",e=>{
  const msg=JSON.parse(e.data),entry=pending.get(msg.id);
  if(!entry)return;
  pending.delete(msg.id);clearTimeout(entry.timer);
  if(msg.error)entry.reject(Error(JSON.stringify(msg.error)));else entry.resolve(msg.result);
 });
 await call("Page.enable");
 await viewport(180,720);
 await call("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/"});
 await waitFor(()=>evaluate("!!document.querySelector('.camera-record-dock .record-shutter') && document.documentElement.dataset.stackedCaptureControls === 'true' && !document.querySelector('.app-splash')"),"compact camera unavailable");
 await delay(350);
 await check("180px cover: dock and navigation remain horizontally reachable",`(()=>{
  const errors=[],dock=document.querySelector(".camera-record-dock"),nav=document.querySelector(".bottom-nav");
  const bounds=dock.getBoundingClientRect();
  if(dock.scrollWidth>dock.clientWidth+2)errors.push("dock horizontal overflow");
  for(const control of dock.querySelectorAll("button,a")){
   const r=control.getBoundingClientRect();
   if(r.width<43.5||r.height<43.5||r.left<bounds.left-1||r.right>bounds.right+1)errors.push("dock "+(control.getAttribute("aria-label")||control.textContent)+" "+r.width+"x"+r.height);
  }
  if(nav.scrollWidth>nav.clientWidth+2)errors.push("nav horizontal overflow");
  for(const b of nav.querySelectorAll("button")){const r=b.getBoundingClientRect();if(r.width<43.5||r.height<43.5)errors.push("nav "+b.textContent);}
  return errors;
 })()`);
 await viewport(430,900);
 await waitFor(()=>evaluate("!!document.querySelector('.camera-record-dock button[aria-label=\\\"Параметры\\\"]') && !document.documentElement.dataset.stackedCaptureControls"),"phone camera settings trigger unavailable");
 await evaluate("document.querySelector('.camera-record-dock button[aria-label=\\\"Параметры\\\"]').click()");
 await waitFor(()=>evaluate("!!document.querySelector('#camera-settings-panel')"),"camera settings unavailable");
 await check("phone camera sheet: opaque throughout opening, no backdrop blur, both themes",`(async()=>{
  const errors=[],root=document.documentElement,sheet=document.querySelector("#camera-settings-panel"),header=sheet.querySelector(".camera-settings-sheet-header");
  const originalDark=root.classList.contains("dark");
  const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
  const ctx=canvas.getContext("2d");
  function alpha(color){ctx.clearRect(0,0,1,1);ctx.fillStyle="transparent";ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return ctx.getImageData(0,0,1,1).data[3];}
  function verify(label){
   for(const element of [sheet,header]){
    if(!element){errors.push(label+" missing surface");continue;}
    const c=getComputedStyle(element);
    if(alpha(c.backgroundColor)!==255)errors.push(label+" translucent "+c.backgroundColor);
    if(c.opacity!=="1")errors.push(label+" opacity "+c.opacity);
    if((c.backdropFilter&&c.backdropFilter!=="none")||(c.webkitBackdropFilter&&c.webkitBackdropFilter!=="none"))errors.push(label+" backdrop blur");
   }
  }
  try{
   verify("initial");
   for(const dark of [false,true]){
    root.classList.toggle("dark",dark);
    await new Promise(resolve=>requestAnimationFrame(resolve));
    verify(dark?"dark":"light");
   }
   await new Promise(resolve=>setTimeout(resolve,200));
   verify("settled");
  }finally{root.classList.toggle("dark",originalDark);}
  return errors;
 })()`);
 await evaluate("document.querySelector('#camera-settings-panel button[aria-label=\\\"Закрыть параметры\\\"]').click()");
 await waitFor(()=>evaluate("!document.querySelector('#camera-settings-panel')"),"camera settings did not close");
 await viewport(800,1000);
 await waitFor(()=>evaluate("document.documentElement.dataset.tabletLayout === 'portrait' && !document.documentElement.dataset.stackedCaptureControls"),"tablet layout unavailable");
 await evaluate("document.querySelectorAll('.bottom-nav button')[2].click()");
 await waitFor(()=>evaluate("!!document.querySelector('.settings-fold-workspace .settings-item select')"),"settings unavailable");
 await delay(350);
 await check("tablet Settings with enlarged text: touch targets and horizontal bounds",`(()=>{
  // Exercise the same CSS flag set by the already tested native font-scale
  // adapter. Browser scaling here is not a claim about physical TalkBack.
  const root=document.documentElement;root.dataset.largeText="true";root.style.fontSize="125%";
  const errors=[],workspace=document.querySelector(".settings-fold-workspace"),bounds=workspace.getBoundingClientRect();
  const controls=workspace.querySelectorAll(".settings-item select,.theme-seg button,.settings-item button");
  if(!controls.length)errors.push("missing settings controls");
  for(const b of controls){const r=b.getBoundingClientRect();if(r.width<43.5||r.height<43.5||r.left<bounds.left-1||r.right>bounds.right+1)errors.push("settings "+b.tagName+" "+r.width+"x"+r.height);}
  root.style.removeProperty("font-size");delete root.dataset.largeText;
  return errors;
 })()`);
 await evaluate("document.querySelectorAll('.bottom-nav button')[1].click()");
 await waitFor(()=>evaluate("!!document.querySelector('.editor-fold-workspace .editor-tab')"),"editor unavailable");
 await delay(350);
 await check("tablet Editor: tabs have reachable touch geometry",`(()=>{
  const workspace=document.querySelector(".editor-fold-workspace"),bounds=workspace.getBoundingClientRect(),errors=[];
  const tabs=workspace.querySelectorAll(".editor-tab");
  if(!tabs.length)errors.push("missing editor tabs");
  for(const b of tabs){const r=b.getBoundingClientRect();if(r.width<43.5||r.height<43.5||r.left<bounds.left-1||r.right>bounds.right+1)errors.push("editor "+b.textContent+" "+r.width+"x"+r.height);}
  return errors;
 })()`);

 // Actual editor, actual scrollport and both real pin buttons.
 await viewport(430,740);
 await waitFor(()=>evaluate("!!document.querySelector('.app-scroll-editor .editor-monitor-block') && document.documentElement.dataset.windowHeight !== 'short' && document.documentElement.dataset.tabletLayout === 'none'"),"phone editor unavailable");
 await delay(350);
 await check("phone Editor: independent pins retain both coordinates through scroll and release",`(async()=>{
  const errors=[],scroll=document.querySelector(".app-scroll-editor"),header=scroll.querySelector(".app-header-editor");
  const monitor=scroll.querySelector(".editor-monitor-block"),timeline=scroll.querySelector(".editor-timeline-block");
  const mb=monitor.querySelector("button[aria-label*='монитор']"),tb=timeline.querySelector("button[aria-label*='таймлайн']");
  const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const rect=el=>{const r=el.getBoundingClientRect();return [r.top,r.left,r.width,r.height];};
  const near=(a,b)=>Math.abs(a-b)<=2;
  const same=(a,b)=>a.every((n,i)=>near(n,b[i]));
  const setPin=async(b,on)=>{if((b.getAttribute("aria-pressed")==="true")!==on){b.click();await settle();}};
  const move=async(y)=>{scroll.scrollTop=y;await settle();};
  try{
   if(!mb||!tb)return ["missing pin buttons"];
   for(const [pm,pt] of [[false,false],[true,false],[false,true],[true,true]]){
    await move(0);await setPin(mb,false);await setPin(tb,false);await move(0);
    const before=[rect(monitor),rect(timeline)],head=rect(header);
    await setPin(mb,pm);await setPin(tb,pt);
    if(!same(before[0],rect(monitor))||!same(before[1],rect(timeline)))errors.push("pin toggle shifts layout "+pm+"/"+pt);
    const max=scroll.scrollHeight-scroll.clientHeight;
    if(max<24){errors.push("insufficient real vertical scroll: "+max);break;}
    for(const y of [Math.min(48,max),max,Math.min(24,max),0]){
     await move(y);
     const actual=scroll.scrollTop;
     if(!same(head,rect(header)))errors.push("header moves at "+actual);
     for(const [el,pinned,index] of [[monitor,pm,0],[timeline,pt,1]]){
      const r=rect(el),expected=before[index][0]-(pinned?0:actual);
      if(!near(r[0],expected))errors.push((index?"timeline":"monitor")+" pin "+pinned+" at "+actual+": "+r[0]+" vs "+expected);
      if(!near(r[1],before[index][1])||!near(r[2],before[index][2])||!near(r[3],before[index][3]))errors.push("panel size/width changed");
     }
    }
   }
   await setPin(mb,false);await setPin(tb,false);await move(Math.min(30,scroll.scrollHeight-scroll.clientHeight));
   const at=rect(timeline);
   await setPin(tb,true);
   if(!same(at,rect(timeline)))errors.push("timeline jumps when pinned while scrolled");
   await move(0);
   if(!same(at,rect(timeline)))errors.push("timeline moves on scroll upward after pinning mid-scroll");
   await move(Math.min(40,scroll.scrollHeight-scroll.clientHeight));
   await setPin(tb,false);
   const unpinned=rect(timeline);
   await move(0);
   if(near(unpinned[0],rect(timeline)[0]))errors.push("unpin does not restore normal scrolling");
  }finally{await setPin(mb,false);await setPin(tb,false);await move(0);}
  return errors;
 })()`);

 // Real production storage modules, independent encoded streams and OPFS/IDB.
 const storageUrl="http://127.0.0.1:"+server.address().port+"/__recording-storage-test";
 await call("Page.navigate",{url:storageUrl});
 await waitFor(()=>evaluate("location.pathname === '/__recording-storage-test' && document.readyState === 'complete'"),"storage test page unavailable");
 const storageEvidence=await evaluate("import('/__recording-storage-fixture.js').then(m=>m.recordStorageFixtures())",90000);
 const timeOrigin=await evaluate("performance.timeOrigin");
 await call("Page.reload");
 await waitFor(()=>evaluate("performance.timeOrigin !== "+timeOrigin+" && location.pathname === '/__recording-storage-test' && document.readyState === 'complete'"),"storage reload unavailable");
 const storageErrors=await evaluate("import('/__recording-storage-fixture.js').then(m=>m.verifyReloadedFixtures("+JSON.stringify(storageEvidence)+"))",30000);
 if(!Array.isArray(storageErrors)||storageErrors.length)throw Error("Recording storage regression: "+JSON.stringify(storageErrors));
 console.log("PASS single/dual recording storage, large independent copy, reload, video and audio decode");
}finally{
 ws?.close();
 try{await closeChrome();}finally{await new Promise(r=>server.close(r));}
}
