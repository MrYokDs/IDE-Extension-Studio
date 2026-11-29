'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { codexHome } = require('./runtime');
const MAX = 8 * 1024 * 1024;
function readDesktopProjects(home = codexHome()) {
  const filename = path.join(home, '.codex-global-state.json');
  try {
    if (fs.statSync(filename).size > MAX) throw Error('Project metadata exceeds size limit.');
    const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
    const projects = Object.entries(data['local-projects'] || {}).filter(([id, value]) => /^[\w-]{1,128}$/.test(id) && value && typeof value.name === 'string' && Array.isArray(value.rootPaths)).map(([id, value]) => ({ id, name: value.name, roots: value.rootPaths.filter(root => typeof root === 'string' && path.isAbsolute(root)) }));
    const known = new Set(projects.map(project => project.id));
    const assignments = new Map(Object.entries(data['thread-project-assignments'] || {}).filter(([, value]) => value?.projectKind === 'local' && known.has(value.projectId)).map(([id, value]) => [id, value.projectId]));
    const hostMappings = data['app-server-project-id-by-legacy-project-id-by-host'] || {};
    const hostKey = Object.keys(hostMappings).find(key => key.startsWith('local:') && path.resolve(key.slice(6)).toLowerCase() === path.resolve(home).toLowerCase());
    const runtimeIds = new Map(Object.entries(hostMappings[hostKey] || {}).filter(([, id]) => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)));
    return { projects, assignments, runtimeIds, source: 'desktop-local-metadata' };
  } catch { return { projects: [], assignments: new Map(), source: 'unavailable' }; }
}
function groupProjectThreads(threads, metadata, folders = null) {
  const normalize = value => path.resolve(value).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const wanted = folders?.map(normalize);
  const projects = new Map(metadata.projects.map(project => [project.id, { ...project, threads: [] }]));
  const legacyIds = new Map([...(metadata.runtimeIds || [])].map(([legacy, native]) => [native, legacy]));
  const fallback = new Map();
  for (const thread of threads) {
    const project = projects.get(metadata.assignments.get(thread.id)) || projects.get(thread.projectId) || projects.get(legacyIds.get(thread.projectId));
    if (project) { project.threads.push(thread); continue; }
    const cwd = thread.cwd || '';
    if (!fallback.has(cwd)) fallback.set(cwd, { id: `folder:${cwd}`, name: cwd ? path.win32.basename(cwd.replace(/\//g, '\\')) : 'No project', roots: cwd ? [cwd] : [], threads: [], inferred: true });
    fallback.get(cwd).threads.push(thread);
  }
  return [...projects.values(), ...fallback.values()].filter(project => (!wanted || project.roots.some(root => wanted.includes(normalize(root))) || project.threads.some(thread => thread.cwd && wanted.includes(normalize(thread.cwd)))) && project.threads.length).map(project => ({ ...project, threads: project.threads.sort((a, b) => b.updatedAt - a.updatedAt) }));
}
module.exports = { readDesktopProjects, groupProjectThreads };
