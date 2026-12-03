// Browser-level smoke test of the BUILT Capacitor app, not a fabricated
// fold or physical Android test. Use existing CI Chrome and Bun only.
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,readFile,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,extname,sep} from "node:path";
const root=resolve(".output/public");
const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".woff2":"font/woff2",".woff":"font/woff"};
const server=createServer(async(req,res)=>{
 try{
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
const pending=new Map();let nextId=0;
function call(method,params={}){
 return new Promise((resolve,reject)=>{
  const id=++nextId;
  const timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout: "+method));},10000);
  pending.set(id,{resolve,reject,timer});
  ws.send(JSON.stringify({id,method,params}));
 });
}
async function evaluate(expression){
 const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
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
 profile=await mkdtemp(resolve(tmpdir(),"multicam-layout-"));
 chrome=spawn(process.env.CHROME_BIN||"google-chrome",["--headless","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 let launchError;
 chrome.on("error",e=>{launchError=e;});
 const port=await waitFor(async()=>{
  if(launchError)throw launchError;
  return (await readFile(resolve(profile,"DevToolsActivePort"),"utf8")).split("\n")[0];
 },"Chrome did not start");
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
}finally{
 ws?.close();chrome?.kill();
 await new Promise(r=>server.close(r));
 if(profile)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
