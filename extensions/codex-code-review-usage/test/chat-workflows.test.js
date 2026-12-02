'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {ContextPicker}=require('../chat-context');
const {elicit,validateValue}=require('../chat-elicitation');
const {QueueRecovery}=require('../chat-recovery');
test('workspace mentions enumerate names only, exclude sensitive/generated paths and read selected bounded text',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'codex-mentions-')),file=path.join(root,'app.js');
 const uri=fsPath=>({scheme:'file',fsPath});let enumerations=0;
 const vscode={workspace:{isTrusted:true,getWorkspaceFolder:()=>({uri:uri(root)}),findFiles:async()=>{enumerations++;return [uri(file),uri(path.join(root,'.env')),uri(path.join(root,'secrets.json')),uri(path.join(root,'node_modules/a.js')),uri(path.join(root,'..','outside.js'))];}}};
 try{
  const picker=new ContextPicker(vscode);const result=await picker.query('app');assert.equal(result.length,1);assert.equal(result[0].label,'app.js');assert.ok(!JSON.stringify(result).includes(root));
  // Query succeeds before contents exist: suggestions do not read files.
  await fs.writeFile(file,'const selected = true;');const selected=await picker.select(result[0].id);assert.equal(selected.text,'const selected = true;');
  await fs.writeFile(file,Buffer.from([0,1,2]));await assert.rejects(picker.select(result[0].id),/UTF-8/);
  const all=await picker.query('');assert.equal(all.length,1);assert.equal(enumerations,1);await assert.rejects(picker.select('forged'));
  vscode.workspace.isTrusted=false;assert.deepEqual(await picker.query(''),[]);await assert.rejects(picker.select(result[0].id));
 }finally{await fs.rm(file,{force:true});await fs.rmdir(root);}
});
test('MCP primitive forms disclose recipient, validate fields and return values only after final Send',async()=>{
 const prompts=[];const vscode={window:{showInformationMessage:async(...args)=>{prompts.push(args);return prompts.length===1?'Continue':'Send';},showInputBox:async options=>{assert.ok(options.validateInput('0'));return '2';},showQuickPick:async options=>options[1]}};
 const result=await elicit(vscode,{mode:'form',serverName:'local-tools',message:'Choose options',requestedSchema:{type:'object',properties:{count:{type:'integer',minimum:1,maximum:3},enabled:{type:'boolean'}},required:['count','enabled']}});
 assert.equal(result.action,'accept');assert.equal(result.content.count,2);assert.equal(result.content.enabled,false);assert.match(prompts[1][0],/local-tools/);
 assert.ok(validateValue({type:'number'},NaN));assert.ok(validateValue({type:'string',format:'email'},'invalid'));
 vscode.window.showInformationMessage=async()=>undefined;assert.equal((await elicit(vscode,{mode:'form',requestedSchema:{type:'object',properties:{}}})).action,'cancel');
 for(const schema of [{type:'array'},{type:'object',properties:{password:{type:'string'}}},{type:'object',properties:{nested:{type:'object'}}}])assert.equal((await elicit(vscode,{mode:'form',requestedSchema:schema})).action,'cancel');
 assert.equal((await elicit(vscode,{mode:'url',url:'https://untrusted.invalid'})).action,'cancel');
});
test('SecretStorage recovery is account/workspace-bound, bounded, opt-in and always paused',async()=>{
 const values=new Map(),secrets={store:async(k,v)=>values.set(k,v),get:async k=>values.get(k),delete:async k=>values.delete(k)};
 const store=new QueueRecovery(secrets,()=>['F:/project']);let opened=0;
 const service={account:{email:'person@example.invalid',type:'chatgpt',plan:'edu'},queue:[{id:'q',threadId:'chat',input:{text:'Continue',mode:'read-only',context:'Selected file'}}],validateInput:input=>{if(!input.text)throw Error('invalid');},emit(){},openThread:async()=>{opened++;}};
 await store.save(service);const record=await store.load(service);assert.equal(record.queue[0].input.text,'Continue');assert.equal(opened,0);
 service.queue=[];await store.restore(service,record);assert.equal(opened,1);assert.equal(service.queuePaused,true);
 service.account.email='another@example.invalid';assert.equal(await store.load(service),null);await assert.rejects(store.restore(service,record),/account/);
 service.account.email='person@example.invalid';service.queue=[{id:'image',threadId:'chat',input:{text:'Image',images:['data:image/png;base64,AAAA']}}];await store.save(service);assert.equal(await store.load(service),null);
 service.queue=[];await store.discard(service);assert.equal(values.size,0);
});

test('real webview host routes slash commands to native services and never sends literal command text as inference',async()=>{
 const {EventEmitter}=require('node:events');const {installCodexChat}=require('../chat-view');let provider,receive;const posted=[],calls=[];
 const source=path.resolve(__dirname,'..'),disposable={dispose(){}};
 const uri=fsPath=>({fsPath,toString(){return 'file://'+this.fsPath;}});
 const service=new EventEmitter();Object.assign(service,{queue:[],busy:false,account:null,thread:null,items:[],collaborationMode:'default',refresh:async()=>calls.push(['refresh']),snapshot:()=>({account:null,models:[],groups:[],recents:[],items:[],queue:[]}),selectCollaborationMode(mode){this.collaborationMode=mode;calls.push(['mode',mode]);},send:async input=>calls.push(['send',input]),newChat:async()=>calls.push(['new']),compact:async()=>calls.push(['compact']),review:async()=>calls.push(['review']),dispose(){this.removeAllListeners();}});
 const vscode={workspace:{isTrusted:true,workspaceFolders:[{uri:uri(source)}],getConfiguration:()=>({get:(_key,fallback)=>fallback})},Uri:{joinPath:(base,...parts)=>uri(path.join(base.fsPath,...parts))},window:{registerWebviewViewProvider:(_id,value)=>{provider=value;return disposable;}},commands:{registerCommand:()=>disposable,executeCommand:async()=>{}},env:{},};
 const context={extensionUri:uri(source),subscriptions:[],globalState:{get:(_key,fallback)=>fallback}};
 installCodexChat(vscode,context,{service});provider.resolveWebviewView({webview:{cspSource:'self',asWebviewUri:value=>value,postMessage:m=>posted.push(m),onDidReceiveMessage:handler=>{receive=handler;return disposable;}}});
 try{
  await receive({type:'ready'});await receive({type:'send',text:'/plan prepare a plan',model:'model',effort:'low',mode:'read-only'});
  const request=calls.find(c=>c[0]==='send')[1];assert.equal(request.text,'prepare a plan');assert.equal(request.collaboration,'plan');assert.equal(request.mode,'read-only');
  const sent=calls.filter(c=>c[0]==='send').length;await receive({type:'send',text:'/code'});await receive({type:'send',text:'/help'});await receive({type:'send',text:'/compact'});await receive({type:'send',text:'/review'});
  assert.equal(calls.filter(c=>c[0]==='send').length,sent);assert.ok(calls.some(c=>c[0]==='compact'));assert.ok(calls.some(c=>c[0]==='review'));assert.equal(service.collaborationMode,'default');
  await receive({type:'send',text:'/new unexpected'});assert.equal(posted.at(-1).type,'error');
 }finally{for(const item of context.subscriptions)item.dispose?.();}
});

test('writer probe asks only native read-only resume and closes its temporary client for every result',async()=>{
 const {probeThreadWriter}=require('../chat-ownership');
 for(const expected of ['available','external','unavailable']){
  let closed=false;const methods=[];const rpc={start:async()=>{},request:async(method,params)=>{methods.push(method);assert.equal(params.sandbox,'read-only');assert.equal(params.excludeTurns,true);if(expected!=='available'){const error=Error('failure');if(expected==='external')error.kind='externalOwner';throw error;}},close:()=>{closed=true;}};
  assert.equal(await probeThreadWriter('unused','thread',{rpcFactory:()=>rpc}),expected);assert.equal(closed,true);assert.deepEqual(methods,['thread/resume']);
 }
});
