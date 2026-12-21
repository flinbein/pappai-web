import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Workspace } from './workspace';
import { IdentityBanner, SessionScreens } from './sign-in';
import { usePanelSession } from './session';
import { workerName } from './connection-key';
import { reloadForStaleChunk } from '../logic/stale-chunk';
import './theme';
import './style.css';

// A lazily loaded chunk of a replaced release is gone: load the new release instead of failing.
window.addEventListener('vite:preloadError', event => {
  let store: Storage;
  try { store = sessionStorage; } catch { return; }
  if (reloadForStaleChunk(store, Date.now())) { event.preventDefault(); location.reload(); }
});

const ConnectPage = lazy(async () => ({default: (await import('./connect')).ConnectPage}));
const EnrollPage = lazy(async () => ({default: (await import('./link-pages')).EnrollPage}));
const ConfirmEmailPage = lazy(async () => ({default: (await import('./link-pages')).ConfirmEmailPage}));

function Panel() {
  const {state, notice, setNotice, banner, setBanner, reload} = usePanelSession();
  return <main>
    <IdentityBanner text={banner} dismiss={() => setBanner('')}/>
    {state.phase === 'ready'
      // Everything the workspace shows belongs to the tab's identity: a new identity starts it afresh.
      ? <Workspace key={workerName(state.session.key)} session={state.session} feedback={setNotice}/>
      : <SessionScreens state={state} reload={reload} feedback={setNotice} title="Sign in to your workspace"/>}
    <p id="notice" role="status">{notice}</p>
  </main>;
}

const router = createBrowserRouter([
  { path: '/connect', element: <main><Suspense fallback={null}><ConnectPage /></Suspense></main> },
  { path: '/enroll', element: <main><Suspense fallback={null}><EnrollPage /></Suspense></main> },
  { path: '/confirm-email', element: <main><Suspense fallback={null}><ConfirmEmailPage /></Suspense></main> },
  { path: '*', element: <Panel /> },
]);
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);
