import Opus from "opusscript";
import {readFileSync} from "node:fs";
const raw=readFileSync(0);
const decoder=new Opus(24000,1,Opus.Application.AUDIO);
const chunks=[];
let size=0;
// 微信 OPUS_RAW_V1 的 16 字节头后为小端长度和逐帧 Opus 数据。
try {
  for(let i=16;i<raw.length;){
    const length=raw.readUInt16LE(i);
    i+=2;
    if(!length||i+length>raw.length||length>1275)throw Error("帧长度异常");
    const pcm=decoder.decode(raw.subarray(i,i+length));
    size+=pcm.length;
    if(size>24000000)throw Error("录音过长");
    chunks.push(Buffer.from(pcm));
    i+=length;
  }
  if(!size) throw Error("空录音");
  process.stdout.write(Buffer.concat(chunks));
} finally {
  decoder.delete();
}
