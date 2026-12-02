'use strict';
const { createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
class QueueRecovery {
  constructor(secrets, folders) { this.secrets = secrets; this.folders = folders; this.pending = Promise.resolve(); }
  key(service) { const a=service.account; return a?.email && this.secrets ? 'codexChat.queue.'+hash([this.folders(),a.type,a.email,a.plan,a.workspaceName]) : null; }
  save(service) {
    const key=this.key(service); if (!key) return Promise.resolve();
    const queue=service.queue.map(q=>({id:q.id,threadId:q.threadId,input:q.input}));
    const value=JSON.stringify({version:1,created:Date.now(),queue});
    const invalid=queue.some(q=>q.input.images?.length) || value.length>256000;
    const stamp=key+':'+service.queue.map(q=>q.id).join(',')+':'+invalid;
    if (this.stamp===stamp) return this.pending; this.stamp=stamp;
    this.pending=this.pending.catch(()=>{}).then(()=>!queue.length||invalid?this.secrets.delete(key):this.secrets.store(key,value));
    if(invalid) service.emit('notice','This queue contains images or exceeds the recovery size limit; it will remain in memory only.');
    return this.pending;
  }
  async load(service) {
    const key=this.key(service); if(!key)return null;
    const raw=await this.secrets.get(key); if(!raw || raw.length>256000)return null;
    let record;try{record=JSON.parse(raw);}catch{return null;}
    if(record.version!==1 || !Array.isArray(record.queue) || !record.queue.length || record.queue.length>8 || !Number.isFinite(record.created) || record.created>Date.now()+60000 || Date.now()-record.created>7*86400000)return null;
    try { for(const q of record.queue){if(typeof q.id!=='string'||typeof q.threadId!=='string'||q.threadId!==record.queue[0].threadId||q.input.images?.length) return null;service.validateInput(q.input);if(!['workspace-write','auto-review','read-only','full-access','custom'].includes(q.input.mode||'workspace-write')||q.input.context!=null&&(typeof q.input.context!=='string'||q.input.context.length>60000)||q.input.collaboration!=null&&!['default','plan'].includes(q.input.collaboration))return null;} }catch{return null;}
    return {key,queue:record.queue};
  }
  async restore(service,record) {
    if(!record || record.key!==this.key(service)||service.busy||service.queue.length)throw Error('Recovery does not match the current idle account/workspace.');
    await service.openThread(record.queue[0].threadId);
    if(service.externalActive)throw Error('Stop or close this chat in the other app before restoring its queue.');
    service.queue=record.queue;service.queuePaused=true;service.emit('update');
  }
  async discard(service) {const key=this.key(service);if(key)await this.secrets.delete(key);this.stamp=null;}
}
module.exports={QueueRecovery};
