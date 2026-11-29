import {useEffect, useState} from 'react';

export function McpConsent() {
  const [request,setRequest]=useState<{program:string;user:string}>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const endpoint='/api/mcp/consent'+location.search;
  useEffect(()=>{
    const life=new AbortController();
    void fetch(endpoint,{signal:life.signal}).then(async res=>{
      if (!res.ok) throw Error(await res.text());
      const data=await res.json();
      if (!life.signal.aborted) setRequest(data);
    }).catch(err=>{if(!life.signal.aborted)setError(err.message);});
    return ()=>life.abort();
  },[endpoint]);
  async function decide(form:HTMLFormElement,decision:string) {
    if (busy || !request) return;
    setError('');
    setBusy(true);
    try {
      const fields=new FormData(form);
      const permissions=decision==='allow' ? JSON.parse(String(fields.get('permissions'))) : null;
      if(permissions!==null && !Array.isArray(permissions)) throw Error('Enter an array of permission rules or null.');
      const res=await fetch(endpoint,{method:'POST',body:new URLSearchParams({
        decision,name:String(fields.get('name')),permissions:JSON.stringify(permissions),
      })});
      if(!res.ok) throw Error(await res.text());
      const {redirect}=await res.json();
      location.assign(redirect);
    } catch(err) {setError((err as Error).message);setBusy(false);}
  }
  return <section id="signin">
    <h1>Connect MCP client</h1>
    {request && <form onSubmit={event=>{
      event.preventDefault();
      const button=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
      void decide(event.currentTarget,button?.value ?? 'allow');
    }}>
      <p><strong>{request.program}</strong> requests access as <strong>{request.user}</strong>.</p>
      <label>Connection name<input name="name" maxLength={255} defaultValue={request.program} required /></label>
      <details><summary>Restrict permissions</summary>
        <label>Permission rules (JSON)<textarea name="permissions" defaultValue="null" rows={6} /></label>
      </details>
      <p>With no restrictions, this client gets all current and future permissions of your user.</p>
      <div className="app-actions"><button disabled={busy} value="allow">Connect</button>
        <button disabled={busy} className="secondary" value="deny" formNoValidate>Cancel</button></div>
    </form>}
    <p role="alert">{error}</p>
  </section>;
}
