import {useEffect,useRef} from 'react';
import {editor} from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/language/json/monaco.contribution.js';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import type {JsonInputProps} from './json-input';
import {getResolvedTheme, subscribeTheme} from './theme';

self.MonacoEnvironment = {getWorker:(_,label) => label === 'json' ? new JsonWorker() : new EditorWorker()};
const editorTheme = () => getResolvedTheme() === 'dark' ? 'vs-dark' : 'vs';
subscribeTheme(() => editor.setTheme(editorTheme()));

export default function MonacoInput({label,value,change}:JsonInputProps) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<editor.IStandaloneCodeEditor | null>(null);
  const latest = useRef({value,change});
  latest.current = {value,change};
  useEffect(() => {
    const input = editor.create(host.current!,{value:latest.current.value,language:'json',ariaLabel:label,theme:editorTheme(),
      automaticLayout:true,minimap:{enabled:false},scrollBeyondLastLine:false,tabSize:2,wordWrap:'on'});
    instance.current = input;
    const listener = input.onDidChangeModelContent(() => {
      const text = input.getValue();
      if (text !== latest.current.value) latest.current.change(text);
    });
    return () => {listener.dispose();input.dispose();instance.current=null;};
  },[label]);
  useEffect(() => {
    if (instance.current && instance.current.getValue() !== value) instance.current.setValue(value);
  },[value]);
  return <div className="json-editor" ref={host}/>;
}
