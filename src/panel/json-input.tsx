import {lazy, Suspense, useEffect, useState} from 'react';
const DesktopEditor = lazy(() => import('./monaco-input'));

export interface JsonInputProps {label:string; value:string; change:(value:string)=>void}
export function JsonInput(props:JsonInputProps) {
  const [mobile,setMobile] = useState(() => matchMedia('(max-width: 45rem), (pointer: coarse)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width: 45rem), (pointer: coarse)');
    const update = () => setMobile(media.matches);
    media.addEventListener('change',update);
    return () => media.removeEventListener('change',update);
  },[]);
  const simple = <textarea aria-label={props.label} rows={8} spellCheck={false}
    value={props.value} onChange={e => props.change(e.target.value)}/>;
  return <div className="json-field"><strong>{props.label}</strong>{mobile ? simple :
    <Suspense fallback={simple}><DesktopEditor {...props}/></Suspense>}</div>;
}
