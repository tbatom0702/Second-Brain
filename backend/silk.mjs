import {decode} from "silk-wasm";
import {readFileSync} from "node:fs";
const pcm = await decode(readFileSync(0), 24000);
if (!pcm.data.length || pcm.data.length > 24000000) throw Error("音频长度异常");
process.stdout.write(pcm.data);
