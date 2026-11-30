'use strict';
const path = require('node:path');
function profileConfig(value, depth = 0) {
  if (depth > 32) throw Error('Permissions profile nesting exceeds the supported limit.');
  if (Array.isArray(value)) return value.map(item => {
    if (item == null) throw Error('Permissions profiles cannot contain null array entries.');
    return profileConfig(item, depth + 1);
  });
  // config/read materializes absent optional fields as null. TOML has no null;
  // the native JSON-to-TOML override converter otherwise turns these into "".
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, item]) => item != null).map(([key, item]) => [key, profileConfig(item, depth + 1)]));
  return value;
}
function buildPermissionPolicy(mode, folders, config) {
  const modes = ['workspace-write', 'auto-review', 'read-only', 'full-access', 'custom'];
  if (!modes.includes(mode)) throw Error('Unsupported permission mode.');
  let sandbox = mode === 'read-only' ? 'read-only' : mode === 'full-access' ? 'danger-full-access' : 'workspace-write';
  let approval = mode === 'full-access' ? 'never' : 'on-request', reviewer = mode === 'auto-review' ? 'auto_review' : 'user';
  let workspace = { writable_roots: folders, network_access: false };
  const profile = mode === 'custom' ? config?.default_permissions : null;
  const named = profile != null;
  if (mode === 'custom') {
    if (named) {
      if (typeof profile !== 'string' || !profile.trim() || profile.length > 256 || /[\x00-\x1f\x7f]/.test(profile)) throw Error('Invalid default_permissions profile id.');
      if (!profile.startsWith(':') && (!config.permissions || !Object.hasOwn(config.permissions, profile) || !config.permissions[profile] || typeof config.permissions[profile] !== 'object' || Array.isArray(config.permissions[profile]))) throw Error('default_permissions must name an existing permissions profile.');
    } else if (!config || !['read-only', 'workspace-write', 'danger-full-access'].includes(config.sandbox_mode) || config.approval_policy == null) throw Error('Custom requires the runtime to return explicit sandbox_mode and approval_policy, or default_permissions. Set them in config.toml and retry.');
    sandbox = config.sandbox_mode; approval = named ? config.approval_policy ?? null : config.approval_policy; reviewer = config.approvals_reviewer || 'user'; workspace = config.sandbox_workspace_write || {};
  }
  if (!['user', 'auto_review', 'guardian_subagent'].includes(reviewer)) throw Error('Unsupported configured approval reviewer.');
  if (named && approval == null) { /* Let the runtime resolve its effective approval default. */ }
  else if (typeof approval === 'string') { if (!['never', 'on-request', 'untrusted'].includes(approval)) throw Error('Unsupported configured approval policy.'); }
  else {
    const granular = approval?.granular, allowed = ['mcp_elicitations','rules','sandbox_approval','request_permissions','skill_approval'];
    if (!granular || Object.keys(approval).length !== 1 || Object.keys(granular).some(k => !allowed.includes(k) || typeof granular[k] !== 'boolean') || ['mcp_elicitations','rules','sandbox_approval'].some(k => typeof granular[k] !== 'boolean')) throw Error('Unsupported granular approval policy.');
    approval = { granular: { ...granular } };
  }
  if (named) {
    // Resolve inheritance, filesystem/network rules and organization restrictions in
    // the native runtime. Never approximate a named profile as a legacy sandbox.
    const common = { ...(approval == null ? {} : { approvalPolicy: approval }), approvalsReviewer: reviewer, permissions: profile };
    const definitions = config.permissions || {};
    const details = config.permissions?.[profile];
    return {
      mode, thread: { ...common, config: { permissions: profileConfig(definitions), default_permissions: profile } }, turn: { ...common },
      // Include all definitions so a changed inherited parent invalidates consent.
      consentScope: JSON.stringify(definitions),
      summary: `Permissions profile: ${profile}\nApproval: ${approval == null ? 'runtime default' : typeof approval === 'string' ? approval : 'granular'}\nReviewer: ${reviewer}\nThe runtime resolves this profile, inherited rules and organization restrictions.\n${details ? JSON.stringify({ extends: details.extends, filesystem: details.filesystem, network: details.network, workspace_roots: details.workspace_roots }, null, 2).slice(0, 12000) : 'Built-in profile; permissions are resolved by the runtime.'}`
    };
  }
  const roots = workspace.writable_roots || [];
  if (!Array.isArray(roots) || roots.some(r => typeof r !== 'string' || !path.isAbsolute(r))) throw Error('Configured writable roots must be absolute paths.');
  for (const key of ['network_access','exclude_slash_tmp','exclude_tmpdir_env_var']) if (workspace[key] != null && typeof workspace[key] !== 'boolean') throw Error('Invalid configured workspace sandbox.');
  const sandboxPolicy = sandbox === 'danger-full-access' ? { type: 'dangerFullAccess' } : sandbox === 'read-only' ? { type: 'readOnly' } : { type: 'workspaceWrite', writableRoots: roots, networkAccess: workspace.network_access === true, ...(mode === 'custom' ? { excludeSlashTmp: workspace.exclude_slash_tmp === true, excludeTmpdirEnvVar: workspace.exclude_tmpdir_env_var === true } : {}) };
  const common = { approvalPolicy: approval, approvalsReviewer: reviewer };
  return { mode, thread: { ...common, sandbox, ...(sandbox === 'workspace-write' && mode === 'custom' ? { config: { sandbox_workspace_write: { writable_roots: roots, network_access: workspace.network_access === true, exclude_slash_tmp: workspace.exclude_slash_tmp === true, exclude_tmpdir_env_var: workspace.exclude_tmpdir_env_var === true } } } : {}) }, turn: { ...common, sandboxPolicy }, summary: `Sandbox: ${sandbox}\nApproval: ${typeof approval === 'string' ? approval : 'granular'}\nReviewer: ${reviewer}\nNetwork: ${sandbox === 'danger-full-access' || sandbox === 'workspace-write' && workspace.network_access === true ? 'allowed' : 'restricted'}\nWritable roots: ${sandbox === 'danger-full-access' ? 'all files accessible to your OS user' : sandbox === 'read-only' ? 'none' : roots.join(', ') || 'runtime workspace defaults'}` };
}
module.exports = { buildPermissionPolicy };
