'use strict';
const path = require('node:path');
function buildPermissionPolicy(mode, folders, config) {
  const modes = ['workspace-write', 'auto-review', 'read-only', 'full-access', 'custom'];
  if (!modes.includes(mode)) throw Error('Unsupported permission mode.');
  let sandbox = mode === 'read-only' ? 'read-only' : mode === 'full-access' ? 'danger-full-access' : 'workspace-write';
  let approval = mode === 'full-access' ? 'never' : 'on-request', reviewer = mode === 'auto-review' ? 'auto_review' : 'user';
  let workspace = { writable_roots: folders, network_access: false };
  if (mode === 'custom') {
    if (!config || !['read-only', 'workspace-write', 'danger-full-access'].includes(config.sandbox_mode) || config.approval_policy == null) throw Error('Custom requires the runtime to return explicit sandbox_mode and approval_policy. Set them in config.toml and retry.');
    if (config.permissions && Object.keys(config.permissions).length) throw Error('Named permissions profiles are not supported by this Custom adapter yet.');
    sandbox = config.sandbox_mode; approval = config.approval_policy; reviewer = config.approvals_reviewer || 'user'; workspace = config.sandbox_workspace_write || {};
  }
  if (!['user', 'auto_review', 'guardian_subagent'].includes(reviewer)) throw Error('Unsupported configured approval reviewer.');
  if (typeof approval === 'string') { if (!['never', 'on-request', 'untrusted'].includes(approval)) throw Error('Unsupported configured approval policy.'); }
  else {
    const granular = approval?.granular, allowed = ['mcp_elicitations','rules','sandbox_approval','request_permissions','skill_approval'];
    if (!granular || Object.keys(approval).length !== 1 || Object.keys(granular).some(k => !allowed.includes(k) || typeof granular[k] !== 'boolean') || ['mcp_elicitations','rules','sandbox_approval'].some(k => typeof granular[k] !== 'boolean')) throw Error('Unsupported granular approval policy.');
    approval = { granular: { ...granular } };
  }
  const roots = workspace.writable_roots || [];
  if (!Array.isArray(roots) || roots.some(r => typeof r !== 'string' || !path.isAbsolute(r))) throw Error('Configured writable roots must be absolute paths.');
  for (const key of ['network_access','exclude_slash_tmp','exclude_tmpdir_env_var']) if (workspace[key] != null && typeof workspace[key] !== 'boolean') throw Error('Invalid configured workspace sandbox.');
  const sandboxPolicy = sandbox === 'danger-full-access' ? { type: 'dangerFullAccess' } : sandbox === 'read-only' ? { type: 'readOnly' } : { type: 'workspaceWrite', writableRoots: roots, networkAccess: workspace.network_access === true, ...(mode === 'custom' ? { excludeSlashTmp: workspace.exclude_slash_tmp === true, excludeTmpdirEnvVar: workspace.exclude_tmpdir_env_var === true } : {}) };
  const common = { approvalPolicy: approval, approvalsReviewer: reviewer };
  return { mode, thread: { ...common, sandbox, ...(sandbox === 'workspace-write' && mode === 'custom' ? { config: { sandbox_workspace_write: { writable_roots: roots, network_access: workspace.network_access === true, exclude_slash_tmp: workspace.exclude_slash_tmp === true, exclude_tmpdir_env_var: workspace.exclude_tmpdir_env_var === true } } } : {}) }, turn: { ...common, sandboxPolicy }, summary: `Sandbox: ${sandbox}\nApproval: ${typeof approval === 'string' ? approval : 'granular'}\nReviewer: ${reviewer}\nNetwork: ${sandbox === 'danger-full-access' || sandbox === 'workspace-write' && workspace.network_access === true ? 'allowed' : 'restricted'}\nWritable roots: ${sandbox === 'danger-full-access' ? 'all files accessible to your OS user' : sandbox === 'read-only' ? 'none' : roots.join(', ') || 'runtime workspace defaults'}` };
}
module.exports = { buildPermissionPolicy };
