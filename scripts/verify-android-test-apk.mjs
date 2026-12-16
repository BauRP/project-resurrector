import { readFileSync } from "node:fs";

function verifiedSignerFingerprint(signature,expected){
 const require=(condition,message)=>{if(!condition)throw new Error(message);};
 const normalize=(value)=>{const digest=value.trim().replace(/:/g,"").toLowerCase();require(/^[0-9a-f]{64}$/.test(digest),"Invalid SHA-256 fingerprint");return digest;};
 const lines=signature.replace(/\r/g,"");
 const counts=[...lines.matchAll(/^[ \t]*Number of signers:[ \t]*(\d+)[ \t]*$/gm)];
 require(counts.length===1&&counts[0][1]==="1","APK must have exactly one verified signer");
 const records=[...lines.matchAll(/^[ \t]*(Signer #(\d+)|V(?:1|2|3(?:\.[12])?|4) Signer(?: #(\d+))?):?[ \t]+certificate SHA-256 digest:[ \t]*([^\n]+)$/gm)];
 require(records.length>0,"No recognized APK signing certificate fingerprint");
 const labels=new Set();
 for(const record of records){
  const label=record[1].replace(/ #1$/,"");
  require((record[2]===undefined||record[2]==="1")&&(record[3]===undefined||record[3]==="1"),"Unexpected APK signer index");
  require(!labels.has(label),"Duplicate APK signer certificate record");labels.add(label);
  require(normalize(record[4])===expected,"APK certificate differs from actual Gradle debug signer");
 }
 const allCertificateLines=lines.split("\n").filter(line=>/certificate SHA-256 digest:/i.test(line));
 require(allCertificateLines.length===records.length,"Unrecognized APK signing certificate record");
 return expected;
}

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
 const actual=verifiedSignerFingerprint(signature,expected);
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

 // Relevant actual report, signature and metadata lines from run #2092, SDK 37.0.0.
 const actualReport="Variant: debug\nConfig: debug\nStore: /home/runner/.config/.android/debug.keystore\nAlias: AndroidDebugKey\nMD5: 93:BD:98:44:A5:77:A3:13:9F:23:13:1B:53:E5:87:B1\nSHA1: 5D:6B:95:C2:76:31:D7:6A:7C:EE:F1:D5:02:26:9E:0F:40:70:6E:9A\nSHA-256: 19:1B:14:6F:EC:B0:64:84:67:D1:C5:23:2F:6D:B4:60:81:F6:16:C8:B5:38:CE:7D:B7:BE:4E:31:FB:DB:14:C6\nValid until: Friday, December 8, 2056\n----------";
 const actualSignature="Verifies\nVerified using v1 scheme (JAR signing): false\nVerified using v2 scheme (APK Signature Scheme v2): true\nVerified using v3 scheme (APK Signature Scheme v3): false\nVerified using v3.1 scheme (APK Signature Scheme v3.1): false\nVerified using v3.2 scheme (APK Signature Scheme v3.2): false\nVerified using v4 scheme (APK Signature Scheme v4): false\nVerified for SourceStamp: false\nNumber of signers: 1\nV2 Signer: certificate DN: C=US, O=Android, CN=Android Debug\nV2 Signer: certificate SHA-256 digest: 191b146fecb0648467d1c5232f6db46081f616c8b538ce7db7be4e31fbdb14c6\nV2 Signer: certificate SHA-1 digest: 5d6b95c27631d76a7ceef1d502269e0f40706e9a\nV2 Signer: certificate MD5 digest: 93bd9844a577a3139f23131b53e587b1\nV2 Signer: key algorithm: RSA\nV2 Signer: key size (bits): 2048\nV2 Signer: public key SHA-256 digest: 1c93966ede5cf14dfbcdb4ebf0888acade1003d24067400093b2ff6e55b89888\nV2 Signer: public key SHA-1 digest: 71d33048e152af4bd7e24e141d90050c7d19b5cf\nV2 Signer: public key MD5 digest: 417836ac4f9e8fa4c51fedbdf0ea1e4d";
 const actualBadging="package: name='app.lovable.multicampov' versionCode='2092' versionName='1.0.2092' platformBuildVersionName='16' platformBuildVersionCode='36' compileSdkVersion='36' compileSdkVersionCodename='16'\nsdkVersion:'24'\nlaunchable-activity: name='app.lovable.multicampov.MainActivity'  label='MULTI-CAM POV' icon=''";
 if(verifyApkIdentity(actualReport,actualSignature,actualBadging,id,version)!=="191b146fecb0648467d1c5232f6db46081f616c8b538ce7db7be4e31fbdb14c6")throw Error("Real #2092 APK evidence rejected");passes++;
 positive(report,"Verifies\nNumber of signers: 1\nV2 Signer: certificate SHA-256 digest: "+fp+"\n",metadata);
 positive(report,"Verifies\nNumber of signers: 1\nV2 Signer: certificate SHA-256 digest: "+fp+"\nV3 Signer: certificate SHA-256 digest: "+fp+"\n",metadata);
 negative(report,"Number of signers: 1\nV2 Signer: certificate SHA-256 digest: "+other+"\n",metadata);
 negative(report,"Number of signers: 2\nV2 Signer: certificate SHA-256 digest: "+fp+"\n",metadata);
 negative(report,"Number of signers: 1\nV2 Signer: certificate SHA-256 digest: "+fp+"\nV2 Signer: certificate SHA-256 digest: "+fp+"\n",metadata);
 negative(report,"Number of signers: 1\nV2 Signer: certificate SHA-256 digest: "+fp+"\nV3 Signer: certificate SHA-256 digest: "+other+"\n",metadata);
 negative(report,"Number of signers: 1\nV2 Signer: certificate SHA-256 digest: "+fp+"\nUnknown Signer: certificate SHA-256 digest: "+fp+"\n",metadata);
 negative(report,"V2 Signer: certificate SHA-256 digest: "+fp+"\n",metadata);
 negative(report,"Number of signers: 1\nV2 Signer #2: certificate SHA-256 digest: "+fp+"\n",metadata);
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
