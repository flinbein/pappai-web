import { createRoot } from 'react-dom/client';
import { Action } from './controls';
import { DebugConsole } from './debug-console';
import { IdentityBanner, SessionScreens } from './sign-in';
import { usePanelSession } from './session';
import { identityLabel } from './identity-menu';
import './theme';
import './style.css';

// The debug console page (/console): the log, tabs and terminals of every workspace tab in this browser, gathered from
// the shared workers over a BroadcastChannel, and an RPC form that runs as this tab's identity.
function ConsolePage() {
  const {state, notice, setNotice, banner, setBanner, reload} = usePanelSession();
  return <main className="standalone-console">
    <IdentityBanner text={banner} dismiss={() => setBanner('')}/>
    {state.phase === 'ready'
      ? <>
        <div className="standalone-console-tools">
          <label className="console-identity">RPC acts as<select value={state.session.identity} onChange={event => event.target.value === '~'
            ? void state.session.actAsOwner() : state.session.choose(event.target.value)}>
            {state.session.choices.map(choice => <option key={choice.id} value={choice.id} disabled={(!!choice.lease && !choice.lease.active) || !!choice.inactive}>
              {choice.lease ? '↳ ' : ''}{choice.name}</option>)}
            {state.session.account.owner && <option value="~">{state.session.kind === 'owner' ? identityLabel(state.session) : 'Act as owner…'}</option>}
          </select></label>
          <Action className="secondary" feedback={setNotice} run={state.session.signOut}>Sign out</Action>
        </div>
        <DebugConsole initial={location.pathname === '/rpc' ? 'RPC' : 'Log'} refresh={async () => {}} feedback={setNotice}/>
      </>
      : <SessionScreens state={state} reload={reload} feedback={setNotice} title="Sign in to the debug console"/>}
    <p id="notice" role="status">{notice}</p>
  </main>;
}

createRoot(document.getElementById('root')!).render(<ConsolePage/>);
