/** Distinguish the requested encoder setting, optional MP4 track header
 * metadata and the actual whole-file average (video+audio+container).
 * No extra media read or guessed success from an interrupted recording. */
export function nativeBitrateEvidence(status:Record<string,unknown>){
 const rate=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<=2147483647?v:null;
 const configured=rate(status["configuredVideoBitrate"]);
 const finalized=(status["state"]==="saved"||status["state"]==="saved_interrupted")&&
   status["mp4TracksInspected"]===true&&status["mp4HasVideoTrack"]===true;
 const bytes=status["savedBytes"],duration=status["mp4DurationMs"];
 const validFile=finalized&&typeof bytes==="number"&&Number.isSafeInteger(bytes)&&bytes>=1024;
 const average=validFile&&typeof duration==="number"&&Number.isSafeInteger(duration)&&duration>0
   ?rate(Math.round(bytes*8000/duration)):null;
 return {configuredVideoBitsPerSecond:configured,videoTrackHeaderBitsPerSecond:validFile?rate(status["mp4VideoTrackBitrate"]):null,averageContainerBitsPerSecond:average};
}
