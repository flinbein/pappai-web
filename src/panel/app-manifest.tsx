import {useEffect,useMemo,useRef,useState} from 'react';
import {call,errorMessage,formatJSON,type Status} from './api';
import {preferTemplateRunner} from './app-configuration';
import {readSchemaInput,SchemaInput} from './schema-input';
import {inlineManifestSchema,manifestLayout} from './schema-contracts';
import {Fields} from './template-fields';
import {collect,validate,type Data,type TemplateForm} from './template-data';
import {manifestFilters,ServerPath} from './server-path';

export interface Template {runner:string;template:string;name:string;type:'form'|'cli';description:string}
export type ManifestSource={manifest?:unknown;file?:string;override?:unknown;templates?:Record<string,{runner:string;template:string}>};
interface Props {id:string;user:string;kind:string;runner?:string;template?:string;title:string;status?:Status;saved:()=>void;schema?:unknown}
export function ManifestEditor({id,user,kind,runner,template,title,status,saved,schema=inlineManifestSchema}:Props) {
  const [form,setForm]=useState<TemplateForm>();
  const [data,setData]=useState<Data>({});
  const [text,setText]=useState('');
  const [file,setFile]=useState('');
  const [original,setOriginal]=useState<ManifestSource>();
  const [notice,setNotice]=useState('');
  const [message,setMessage]=useState('');
  const [preview,setPreview]=useState<unknown>();
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const mounted=useRef(true);
  const panel=useRef<HTMLElement>(null);
  const identity=useMemo(()=>({runner,template}),[runner,template]);
  useEffect(()=>{
    mounted.current=true;
    let active=true;
    void (async()=>{
      try {
        if(kind==='template') {
          const result=await call<TemplateForm>(id,'$.app.manifest.template.createForm',identity);
          if(active){setForm(result);setData(result.formData);}
        } else {
          const source=await call<ManifestSource>(id,'$.app.manifest.get');
          if(!active)return;
          setOriginal(source);setFile(source.file??'');
          if(kind==='json'){
            if(source.file)setNotice('Applying inline JSON stops this APP from following '+source.file+'.');
            setText(formatJSON(source.manifest??{}));
          }
        }
      } catch(e) {if(active)setNotice(previous=>(previous?previous+' ':'')+(kind==='template'?'Could not load this form. ':'Current settings could not be read. Applying replaces the manifest. ')+errorMessage(e));}
      finally {if(active)setLoading(false);}
    })();
    return ()=>{active=false;mounted.current=false;};
  },[id,kind,identity]);
  function edited() {setPreview(undefined);setMessage('');}
  async function submit(apply:boolean) {
    setBusy(true);setMessage('');
    try {
      let manifest=preview;
      let source:ManifestSource;
      if(kind==='file'){
        if(!file.startsWith('/') || file.split('/').some(p=>p==='.' || p==='..') || !file.endsWith('.json') || /^\/tmp(?:\/|$)/.test(file)) throw Error('Choose an absolute .json file outside /tmp.');
        source=file===original?.file?original:{file};
      } else {
        if(kind==='json') manifest=readSchemaInput(text,schema);
        else if(manifest===undefined && form) {
          const formData=collect(form.elements,data);
          validate(form.schema,formData,'');
          manifest=await call(id,'$.app.manifest.template.generate',{...identity,formData});
        }
        source={manifest};
      }
      if(!mounted.current)return;
      if(!apply){setPreview(manifest);return;}
      if(status==='working' && !window.confirm('This APP is running. Apply the manifest now?'))return;
      if (kind==='template' && runner && template && manifest && typeof manifest==='object') {
        const selected=await call<{selected?:{configuration:string}}>(id,'$.app.runnerConfiguration.get').catch(()=>undefined);
        const configurations='run' in manifest ? manifest.run : manifest;
        if (configurations && typeof configurations==='object') {
          const names=Object.keys(configurations);
          const name=names.length===1 ? names[0] : names.includes(selected?.selected?.configuration ?? '')
            ? selected?.selected?.configuration : names.includes(template) ? template : undefined;
          if (name) source.templates={[name]:{runner,template}};
        }
      }
      if (!mounted.current) return;
      await call(id,'$.app.manifest.set',{source});
      let feedback='Manifest saved.';
      if(kind==='json') {
        try {
          const applied=await call<ManifestSource>(id,'$.app.manifest.get');
          if(mounted.current){setText(formatJSON(applied.manifest));setNotice('');setOriginal(applied);}
        } catch { /* A USER with write access can apply even when reading is denied. */ }
      }
      if(runner) {
        try {await preferTemplateRunner(id,runner);}
        catch(e){feedback+=' Check the runner selection. '+errorMessage(e);}
      }
      if(mounted.current){setMessage(feedback);saved();}
    } catch(e){
      if(mounted.current){
        const reason=errorMessage(e);
        setMessage(reason);
        const pointer=reason.match(/^\s*(\/[^\s:]*)/)?.[1];
        if(pointer) {
          const fields=Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-field-path]')??[]);
          const target=fields.reverse().find(field=>pointer===field.dataset.fieldPath || pointer.startsWith(field.dataset.fieldPath+'/'));
          target?.scrollIntoView({block:'nearest'});
          target?.querySelector<HTMLElement>('input, select, textarea')?.focus({preventScroll:true});
        }
      }
    }
    finally{if(mounted.current)setBusy(false);}
  }
  return <section className="manifest-editor" ref={panel}><h2>{title}</h2>{notice && <p className="template-warning">{notice}</p>}
    {loading?<p>Loading settings…</p>:<fieldset disabled={busy} inert={busy}>
    {kind==='template' && form && <Fields elements={form.elements} data={data} user={user} change={v=>{edited();setData(v);}}/>}
    {kind==='json' && <SchemaInput label="Manifest" schema={schema} layout={manifestLayout(schema,text)} value={text} seedOptional={false}
      change={v=>{edited();setText(v);}}/>}
    {kind==='file' && <ServerPath expanded user={user} filters={manifestFilters} label="Manifest file" value={file} change={v=>{edited();setFile(v);}}/>}
    {(kind!=='template'||form) && <div className="app-actions">{form && <button className="secondary" onClick={()=>void submit(false)}>Preview JSON</button>}
    <button id="app-save" onClick={()=>void submit(true)}>Apply</button></div>}</fieldset>}
    {preview!==undefined && <pre aria-label="Generated manifest">{formatJSON(preview)}</pre>}
    <p id="app-feedback" role="status">{message}</p>
  </section>;
}
