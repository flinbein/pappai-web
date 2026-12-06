import {propsOf,record} from '../panel/schema-draft.ts';

export function reconcileMcpSelection(text:string,schema:unknown) {
  const parameters=propsOf(schema);
  const values=propsOf(parameters.mcp);
  if (!Object.hasOwn(values,'pappai')) return;
  let input:unknown;
  try { input=JSON.parse(text); } catch { return; }
  if (!record(input) || (input.mcp!==undefined && !record(input.mcp))) return;
  const previous=input.mcp ?? {};
  const removed=Object.keys(previous).filter(name=>!Object.hasOwn(values,name) && previous[name]===true);
  const mcp=Object.fromEntries(Object.keys(values).map(name=>[name,Object.hasOwn(previous,name) ? previous[name] : name==='pappai']));
  const adminMissing=Object.hasOwn(parameters,'asAdministrator') && !Object.hasOwn(input,'asAdministrator');
  if (!adminMissing && JSON.stringify(previous)===JSON.stringify(mcp) && input.mcp!==undefined) return;
  return {text:JSON.stringify({...(adminMissing && {asAdministrator:false}),...input,mcp},null,2),removed};
}
