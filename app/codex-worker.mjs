// Host process only. Read a single edit request over stdin and return a structured proposal.
import { Codex } from '@openai/codex-sdk';
import { readFileSync } from 'node:fs';
const send = obj => process.stdout.write(JSON.stringify(obj));
try {
 const req=JSON.parse(readFileSync(0,'utf8'));
 const env={...process.env};
 const config={
  cli_auth_credentials_store:'file',
  features:{shell_tool:false,unified_exec:false,apps:false,plugins:false,hooks:false,multi_agent:false,multi_agent_v2:false,js_repl:false,skill_search:false,skip_host_skill_discovery:true},
  project_doc_max_bytes:0,web_search:'disabled',developer_instructions:'You assist with academic writing and data visualization. Follow the specified JSON format. No tools, file access or external actions.'
 };
 if(req.relay){
  // The independent provider gets a disposable home separate from host login and instructions.
  env.CODEX_HOME=process.cwd();
  for(const k of Object.keys(env))if(/^OPENAI_|^CODEX_API_KEY$/i.test(k))delete env[k];
  config.model_provider='desk_revision';
  config.model_providers={desk_revision:{name:'Desk revision',base_url:req.relay.url,env_key:'DESK_REVISION_KEY',wire_api:'responses',requires_openai_auth:false,request_max_retries:1,stream_max_retries:1}};
  env.DESK_REVISION_KEY=req.relay.key;
 }
 const sdk=new Codex({codexPathOverride:req.cli,env,config,configOverrides:[]});
 const options={sandboxMode:'read-only',approvalPolicy:'never',skipGitRepoCheck:true,workingDirectory:process.cwd(),networkAccessEnabled:false,webSearchMode:'disabled'};
 if(req.model)options.model=req.model;
 const thread=sdk.startThread(options);
 const outputSchema=req.schema;
 const prompt=req.prompt;
 const result=await thread.run(prompt,{outputSchema,signal:AbortSignal.timeout(210000)});
 const clean=result.finalResponse.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'');
 const parsed=JSON.parse(clean);
 send({ok:true,value:parsed});
} catch(e) {
 const s=String(e?.message||'');
 const code=/401|403|unauthori[sz]ed|authentication|required.*login|invalid_api_key/i.test(s)?'auth':/429|rate.limit|insufficient.quota/i.test(s)?'quota':/timed out|abort|timeout/i.test(s)?'timeout':/unsupported|not found|unknown model|404/i.test(s)?'unsupported':/network|connect|stream dis|fetch failed|502|503|transport/i.test(s)?'network':/JSON|Unexpected token/i.test(s)?'output':'config';
 send({ok:false,code});
}
