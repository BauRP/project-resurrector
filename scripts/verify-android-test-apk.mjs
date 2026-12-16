import { readFileSync } from "node:fs";

function verifyApkIdentity(report,signature,badging,appId,version){
 const require=(condition,message)=>{if(!condition)throw new Error(message);};
 const normalize=(value)=>{const digest=value.trim().replace(/:/g,"").toLowerCase();require(/^[0-9a-f]{64}$/.test(digest),"Invalid SHA-256 fingerprint");return digest;};
 const lines=report.replace(/\r/g,"").split("\n");
 const starts=lines.map((line,index)=>({line,index})).filter(x=>/^\s*Variant:\s*debug\s*$/.test(x.line));
 require(starts.length===1,"Gradle signing report must contain exactly one debug variant");
 const start=starts[0].index+1;
 let end=lines.findIndex((line,index)=>index>=start&&/^\s*Variant:/.test(line));if(end<0)end=lines.length;
 const block=lines.slice(start,end).join("\n");
 require(/^\s*Config:\s*debug\s*$/m.test(block),"Gradle debug signing configuration not found");
 const expectedRows=[...block.matchAll(/^[ \t]*SHA-256:[ \t]*([^\r\n]+)$/gm)];
 require(expectedRows.length===1,"Gradle debug certificate fingerprint missing or ambiguous");
 const expected=normalize(expectedRows[0][1]);
 const actualRows=[...signature.replace(/\r/g,"").matchAll(/^[ \t]*Signer #(\d+) certificate SHA-256 digest:[ \t]*([^\r\n]+)$/gm)];
 require(actualRows.length===1&&actualRows[0][1]==="1","APK must have exactly one verified signing certificate");
 const actual=normalize(actualRows[0][2]);
 require(actual===expected,"APK certificate differs from actual Gradle debug signer");
 const counts=[...signature.matchAll(/^[ \t]*Number of signers:[ \t]*(\d+)[ \t]*\r?$/gm)];
 require(counts.length<=1&&(counts.length===0||counts[0][1]==="1"),"Unexpected APK signer count");
 const rows=badging.replace(/\r/g,"").split("\n");
 const pkg=rows.filter(line=>line.startsWith("package:"));
 require(pkg.length===1,"APK package metadata missing or ambiguous");
 const fields=new Map([...pkg[0].matchAll(/(?:^|\s)(name|versionCode|versionName)='([^']*)'/g)].map(x=>[x[1],x[2]]));
 require(fields.get("name")===appId&&fields.get("versionCode")===version&&fields.get("versionName")==="1.0."+version,"APK package ID or version differs from expected build");
 require(rows.filter(line=>line.startsWith("sdkVersion:")).length===1&&rows.includes("sdkVersion:'24'"),"APK minimum Android SDK is not 24");
 require(rows.some(line=>line.startsWith("launchable-activity:")&&line.includes("name='"+appId+".MainActivity'")),"APK launcher MainActivity missing");
 return actual;
}

function selfTest(){
 const fp="ab".repeat(32),other="cd".repeat(32);
 const report="Variant: debug\nConfig: debug\nStore: /actual/sdk/debug.keystore\nAlias: AndroidDebugKey\nSHA-256: "+fp.toUpperCase().match(/../g).join(":")+"\nVariant: release\nConfig: release\nSHA-256: "+other+"\n";
 const signature="Verifies\nNumber of signers: 1\nSigner #1 certificate SHA-256 digest: "+fp+"\n";
 const id="app.lovable.multicampov",version="2092";
 const metadata="package: name='"+id+"' versionCode='2092' versionName='1.0.2092'\nsdkVersion:'24'\nlaunchable-activity: name='"+id+".MainActivity' label='' icon=''\n";
 let passes=0;
 const positive=(r,s,m)=>{if(verifyApkIdentity(r,s,m,id,version)!==fp)throw Error("Unexpected fingerprint");passes++;};
 const negative=(r,s,m)=>{let rejected=false;try{verifyApkIdentity(r,s,m,id,version);}catch{rejected=true;}if(!rejected)throw Error("Invalid APK evidence accepted");passes++;};
 positive(report,signature,metadata);
 positive(report.replace(/\n/g,"\r\n"),signature.replace(fp,fp.toUpperCase().match(/../g).join(":")),metadata.replace(/\n/g,"\r\n"));
 negative(report,signature.replace(fp,other),metadata);
 negative(report,signature+"Signer #2 certificate SHA-256 digest: "+other+"\n",metadata);
 negative(report,signature.replace("Number of signers: 1","Number of signers: 2"),metadata);
 negative(report,signature.replace(fp,"bad"),metadata);
 negative(report.replace("Variant: debug","Variant: other"),signature,metadata);
 negative(report.replace("Config: debug","Config: release"),signature,metadata);
 negative(report+report,signature,metadata);
 negative(report,signature,metadata.replace("versionCode='2092'","versionCode='2091'"));
 negative(report,signature,metadata.replace("versionName='1.0.2092'","versionName='1.0.2091'"));
 negative(report,signature,metadata.replace(id,"other.app"));
 negative(report,signature,metadata.replace("sdkVersion:'24'","sdkVersion:'25'"));
 negative(report,signature,metadata.replace(".MainActivity",".OtherActivity"));
 return passes;
}

try {
 if (process.argv[2] === "--self-test") {
  console.log("APK identity verifier: " + selfTest() + " fixture cases PASS");
 } else {
  const [report,signature,badging,appId,version]=process.argv.slice(2);
  if(!report||!signature||!badging||!appId||!version)throw new Error("Missing APK verification inputs");
  const fingerprint=verifyApkIdentity(readFileSync(report,"utf8"),readFileSync(signature,"utf8"),readFileSync(badging,"utf8"),appId,version);
  console.log("Verified single debug signer SHA-256: "+fingerprint);
  console.log("Verified APK package, version, Android minSdk and launcher");
 }
} catch(error) {
 console.error("::error::APK verification failed: "+error.message);
 process.exitCode=1;
}
