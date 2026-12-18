const Extractor=require("word-extractor");
const {readFileSync}=require("node:fs");
new Extractor().extract(readFileSync(0)).then(doc=>{
  process.stdout.write(doc.getBody());
}).catch(()=>{ process.exitCode=1; });
