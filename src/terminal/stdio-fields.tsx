import {useRef} from 'react';
import type {Stdio} from './launch-input';

const inputChoices={keyboard:'⌨ Keyboard',file:'▤ Local file',server:'▤ Server file'} as const;
const outputChoices={screen:'▣ Screen',download:'⇩ Download',server:'▤ Server file'} as const;

function RouteChoice<T extends string>({name,options,value,label,change}:{name:string;options:Record<T,string>;value:T;label?:string;change(value:T):void}) {
  const menu=useRef<HTMLDetailsElement>(null);
  return <div className="stdio-row">
    <span>{name}</span>
    <details ref={menu} className="stdio-menu">
      <summary aria-label={name+': '+(label??options[value])}>{label??options[value]}</summary>
      <div>{(Object.keys(options) as T[]).map(option=><button type="button" key={option} onClick={()=>{
        menu.current!.open=false;change(option);
      }}>{options[option]}</button>)}</div>
    </details>
  </div>;
}

export function StdioFields({stdio,change,upload,changeUpload,initiallyOpen}:{stdio:Stdio;change(value:Stdio):void;upload?:File;changeUpload(file:File):void;initiallyOpen?:boolean}) {
  const picker=useRef<HTMLInputElement>(null);
  return <details className="terminal-stdio" open={initiallyOpen}><summary>stdio</summary>
    <RouteChoice name="stdin" options={inputChoices} value={stdio.stdin}
      label={stdio.stdin==='file' && upload ? '▤ '+upload.name : stdio.stdin==='server' && stdio.inputPath ? '▤ '+stdio.inputPath : undefined}
      change={stdin=>{
        if(stdin==='file') {if(picker.current){picker.current.value='';picker.current.click();}}
        else change({...stdio,stdin});
      }}/>
    <input ref={picker} type="file" hidden aria-label="Local input file" onChange={event=>{
      const file=event.target.files?.[0];
      if(file) {changeUpload(file);change({...stdio,stdin:'file'});}
    }}/>
    {stdio.stdin==='server' && <input aria-label="Server input path" placeholder="/workspace/input" value={stdio.inputPath??''}
      autoCapitalize="off" spellCheck={false} onChange={event=>change({...stdio,inputPath:event.target.value})}/>}
    <RouteChoice name="stdout" options={outputChoices} value={stdio.stdout}
      label={stdio.stdout==='server' && stdio.outputPath ? '▤ '+stdio.outputPath : undefined}
      change={stdout=>change({...stdio,stdout})}/>
    {stdio.stdout==='server' && <input aria-label="Server output path" placeholder="/workspace/output" value={stdio.outputPath??''}
      autoCapitalize="off" spellCheck={false} onChange={event=>change({...stdio,outputPath:event.target.value})}/>}
  </details>;
}
