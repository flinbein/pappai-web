import {useState} from 'react';
import {Dialog} from './controls';

// A second way to run a method: with a lease for the call that lends everything, after a question.
export function LendAll({label, app, disabled, run}: {label: string; app: string; disabled?: boolean; run(): void}) {
  const [asking, setAsking] = useState(false);
  return <>
    <button type="button" className="secondary" disabled={disabled} onClick={() => setAsking(true)}>{label}</button>
    {asking && <Dialog id="lend-all" labelledBy="lend-all-title" close={() => setAsking(false)}>
      <h2 id="lend-all-title">Give this app all your permissions?</h2>
      <p>While this call runs, “{app}” can read and change your files, run programs and manage pappai as you.</p>
      <div className="app-actions">
        <button type="button" className="secondary" onClick={() => setAsking(false)}>Cancel</button>
        <button type="button" onClick={() => {setAsking(false); run();}}>Continue</button>
      </div>
    </Dialog>}
  </>;
}
