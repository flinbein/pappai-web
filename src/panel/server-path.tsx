import {useEffect,useRef,useState} from 'react';
import {call,errorMessage,rpc} from './api';

interface Entry {name:string; type:'directory'|'file'}
const parent = (path:string) => path.slice(0,path.lastIndexOf('/')) || '/';
const excluded = (path:string,filters:string[]) => filters.filter(f=>f.startsWith('!/')).some(f=>path===f.slice(1) || path.startsWith(f.slice(1)+'/'));
const emptyFilters:string[]=[];
export const manifestFilters=['.json','!/tmp'];
export function ServerPath({value,change,user,filters=emptyFilters,label='Server path',expanded=false,directory=false}:{
  value:string; change:(path:string)=>void; user:string; filters?:string[]; label?:string; expanded?:boolean; directory?:boolean;
}) {
  const [open,setOpen]=useState(expanded);
  const [folder,setFolder]=useState('');
  const [entries,setEntries]=useState<Entry[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef(0);
  const draft=useRef(value); draft.current=value;
  const extensions=filters.filter(f=>f.startsWith('.'));
  async function load(paths:string[],token:number) {
    let last:unknown = Error('No available directory.');
    for (const path of new Set(paths)) {
      if (token!==request.current) return;
      if (!path.startsWith('/') || excluded(path,filters)) continue;
      try {
        const listing=await rpc<{path:string;entries:Entry[]}>('files.list',{path});
        if (request.current===token) {
          setEntries(listing.entries);setFolder(listing.path);setError('');setBusy(false);
        }
        return;
      } catch(e) {last=e;}
    }
    if (request.current===token) {setError(errorMessage(last));setBusy(false);}
  }
  useEffect(()=>{
    if (!open) return;
    const token=++request.current;
    setBusy(true);
    void (async()=>{
      const env=await call<{env:Record<string,string>}>(user,'$.user.env.list').catch(()=>({env:{HOME:''}}));
      const candidate=draft.current;
      await load([...(candidate.startsWith('/') ? [directory ? candidate : parent(candidate)] : []),env.env.HOME || '/','/'],token);
    })();
    return ()=>{request.current++;};
  },[open,user,filters,directory]);
  function navigate(path:string) {setBusy(true); void load([path],++request.current);}
  return <div><label>{label}<input value={value} onChange={e=>change(e.target.value)}/></label>
    <button type="button" className="secondary" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Close browser':'Browse'}</button>
    {open && <div className="path-browser" aria-busy={busy}><strong>{folder}</strong>
      {folder && folder!=='/' && <button type="button" onClick={()=>navigate(parent(folder))}>Parent directory</button>}
      {directory && folder && <button type="button" onClick={()=>{change(folder);setOpen(false);}}>Use this directory</button>}
      <ul>{entries.map(entry=>{
        const path=(folder==='/'?'':folder)+'/'+entry.name;
        const dir=entry.type==='directory';
        if (excluded(path,filters) || !dir && (directory || extensions.length && !extensions.some(s=>path.endsWith(s)))) return null;
        return <li key={entry.name}><button type="button" onClick={()=>dir?navigate(path):change(path)}>{entry.name}{dir?' /':''}</button></li>;
      })}</ul>{error && <p role="alert">{error}</p>}</div>}
  </div>;
}
