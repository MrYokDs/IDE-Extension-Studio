'use strict';
function validateValue(schema, value) {
  if (schema.enum && !schema.enum.includes(value)) return 'Choose one of the provided values.';
  if (schema.type === 'string') {
    if (typeof value !== 'string' || value.length < (schema.minLength ?? 0) || value.length > Math.min(schema.maxLength ?? 4000,4000)) return 'Enter text within the requested length.';
    if (schema.enum && !schema.enum.includes(value)) return 'Choose one of the provided values.';
    if (schema.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Enter an email address.';
    if (schema.format === 'uri') { try { new URL(value); } catch { return 'Enter an absolute URI.'; } }
    if (schema.format && !['email','uri','date','date-time'].includes(schema.format)) return 'Unsupported field format.';
    if (['date','date-time'].includes(schema.format) && Number.isNaN(Date.parse(value))) return 'Enter a valid date.';
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (!Number.isFinite(value) || schema.type === 'integer' && !Number.isInteger(value) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)) return 'Enter a number within the requested range.';
  } else if (schema.type === 'boolean') { if (typeof value !== 'boolean') return 'Choose Yes or No.'; }
  else return 'Unsupported field type.';
}
async function elicit(vscode, params) {
  const title = `MCP: ${String(params.serverName || 'Tool').slice(0,120)}`;
  if (params.mode !== 'form' || params.requestedSchema?.type !== 'object') { vscode.window.showInformationMessage(`${title}: this request type requires a client feature that is not available yet.`); return { action: 'cancel' }; }
  const schema = params.requestedSchema, entries = Object.entries(schema.properties || {}), required = schema.required || [];
  if (entries.length > 16 || JSON.stringify(schema).length > 20000 || required.some(k => !Object.hasOwn(schema.properties || {}, k)) || entries.some(([key,field]) => /^(?:password|api[_-]?key|access[_-]?token|refresh[_-]?token|secret|private[_-]?key)$/i.test(key) || !['string','number','integer','boolean'].includes(field.type) || Object.keys(field).some(key => !['type','title','description','default','format','minLength','maxLength','minimum','maximum','enum','enumNames'].includes(key)))) return { action: 'cancel' };
  const decision = await vscode.window.showInformationMessage(`${title} requests information`, { modal: true, detail: String(params.message || '').slice(0,4000) + '\nValues you provide will be sent to this MCP server after final confirmation.' }, 'Continue', 'Decline');
  if (decision !== 'Continue') return { action: decision === 'Decline' ? 'decline' : 'cancel' };
  const content = Object.create(null);
  for (const [key, field] of entries) {
    const prompt = String(field.description || field.title || key).slice(0,500); let value;
    if (field.type === 'boolean' || Array.isArray(field.enum)) {
      const values = field.type === 'boolean' ? [true,false] : field.enum;
      if (values.length > 100 || values.some(v => !['boolean','string','number'].includes(typeof v))) return { action: 'cancel' };
      const options = values.map((v,index) => ({ label: String(field.enumNames?.[index] || v), value: v }));
      if (!required.includes(key)) options.push({label:'Skip optional field',skip:true});
      const selected = await vscode.window.showQuickPick(options,{title,placeHolder:prompt,ignoreFocusOut:true});
      if (!selected) return {action:'cancel'}; if (selected.skip) continue; value=selected.value;
    } else {
      const raw = await vscode.window.showInputBox({title,prompt,ignoreFocusOut:true,validateInput: text => !text && !required.includes(key) ? undefined : validateValue(field,field.type==='string'?text:Number(text))});
      if (raw == null) return {action:'cancel'}; if (!raw && !required.includes(key)) continue;
      value = field.type==='string'?raw:Number(raw);
    }
    if (validateValue(field,value)) return {action:'cancel'};
    Object.defineProperty(content,key,{value,enumerable:true});
  }
  if (JSON.stringify(content).length > 12000) return {action:'cancel'};
  const confirm = await vscode.window.showInformationMessage(`Send these values to ${title}?`,{modal:true,detail:JSON.stringify(content,null,2).slice(0,16000)},'Send','Cancel');
  return confirm === 'Send' ? {action:'accept',content} : {action:'cancel'};
}
module.exports = { elicit, validateValue };
