import {useId,useRef} from 'react';
import {fileGrantModes,suggestedFilePaths,type FileGrantMode,type FileGrantRow} from './file-grants';
import './file-access.css';

export type FileAccessRow = FileGrantRow & {id:string};

function PathIcon({path}:{path:string}) {
  const directory=path.endsWith('/');
  const label=directory?'Directory and descendants':'File';
  return <span className="file-access-icon" role="img" aria-label={label} title={label}>{directory?'📁':'📄'}</span>;
}

function GrantModes({modes, choose}:{modes:FileGrantMode[];choose(mode:FileGrantMode):void}) {
  return <div className="file-access-modes" role="group" aria-label="Access modes">
    {fileGrantModes.map(mode=><button type="button" className="secondary" key={mode}
      aria-pressed={modes.includes(mode)} onClick={()=>choose(mode)}>{mode}</button>)}
  </div>;
}

export function FileAccess({hint,values,rows,change}:{
  hint?:string;values:unknown;rows:FileAccessRow[];change(rows:FileAccessRow[]):void;
}) {
  const instance=useId();
  const nextId=useRef(0);
  const addedPaths=new Set(rows.map(row=>row.path));
  const suggestions=suggestedFilePaths(values).filter(path=>!addedPaths.has(path));
  const count=rows.reduce((total,row)=>total+row.modes.length,0);
  function add(path='',modes:FileGrantMode[]=[]) {
    change([...rows,{id:`${instance}-${++nextId.current}`,path,modes}]);
  }
  function update(id:string,patch:Partial<FileGrantRow>) {
    change(rows.map(row=>row.id===id?{...row,...patch}:row));
  }
  return <details className="file-access">
    <summary>File access{count>0 && <small> · {count} {count===1?'grant':'grants'}</small>}
      {count===0 && suggestions.length>0 && <small> · {suggestions.length} {suggestions.length===1?'suggestion':'suggestions'}</small>}
    </summary>
    <div className="file-access-body">
      {hint && <span>{hint}</span>}
      <small>End a directory path with / to include its descendants.</small>
      {rows.map((row,index)=><div className="file-access-row" key={row.id}>
        <div className="file-access-path">
          <PathIcon path={row.path}/>
          <input aria-label={`Grant path ${index+1}`} placeholder="Absolute path" spellCheck={false} autoCapitalize="off"
            value={row.path} onChange={event=>update(row.id,{path:event.target.value})}/>
        </div>
        <GrantModes modes={row.modes} choose={mode=>update(row.id,{modes:row.modes.includes(mode)
          ?row.modes.filter(value=>value!==mode):[...row.modes,mode]})}/>
        <button type="button" className="secondary" aria-label={`Remove grant path ${index+1}`}
          onClick={()=>change(rows.filter(value=>value.id!==row.id))}>×</button>
      </div>)}
      <button type="button" className="secondary file-access-add" onClick={()=>add()}>+ Add path</button>
      {suggestions.length>0 && <div className="file-access-suggestions">
        <small>Suggested paths</small>
        {suggestions.map(path=><div className="file-access-row" key={path}>
          <div className="file-access-path"><PathIcon path={path}/><code>{path}</code></div>
          <GrantModes modes={[]} choose={mode=>add(path,[mode])}/>
        </div>)}
      </div>}
    </div>
  </details>;
}
