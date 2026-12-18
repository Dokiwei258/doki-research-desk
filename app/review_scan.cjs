// Execute the trusted workbench parser only. Manuscripts arrive as JSON on stdin.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const src=fs.readFileSync(path.join(__dirname,'parser.js'),'utf8');
try{
 const out=vm.runInNewContext(src+'\n'+[
  'MAIN=payload.main; BIB=payload.bib;',
  'const doc=scan(payload.files), result=doc.build();',
  'if(Object.keys(payload.files).some(k=>result[k]!==payload.files[k]))throw Error("分块回写与原文不一致");',
  'JSON.stringify({sections:doc.sections.length,blocks:doc.all.length,types:doc.counter})'
 ].join('\n'),{payload:input},{timeout:15000});
 process.stdout.write(out);
}catch(err){process.stderr.write(String(err.message).slice(0,250));process.exitCode=2}
