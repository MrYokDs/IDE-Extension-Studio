'use strict';
const { CodexRPC } = require('./rpc-client');
// A metadata read is process-local and does not reveal a foreign writer lock.
// Ask a short-lived native client to resume read-only; never send a turn, force
// takeover, remove lock files, or leave the probe holding an available writer.
async function probeThreadWriter(executable, threadId, options = {}) {
  const rpc = options.rpcFactory ? options.rpcFactory() : new CodexRPC(executable, { timeoutMs: 8000 });
  try {
    await rpc.start();
    await rpc.request('thread/resume', { threadId, excludeTurns: true, sandbox: 'read-only', approvalPolicy: 'on-request' });
    return 'available';
  } catch (error) { return error.kind === 'externalOwner' ? 'external' : 'unavailable'; }
  finally {
    const closed = rpc.child && rpc.child.exitCode == null ? new Promise(resolve => {
      const timer = setTimeout(resolve, 1000);
      rpc.child.once('close', () => { clearTimeout(timer); resolve(); });
    }) : Promise.resolve();
    rpc.close(); await closed;
  }
}
module.exports = { probeThreadWriter };
