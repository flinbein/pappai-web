import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { call, errorMessage } from './api';
import type { Catalog, DirectoryNode, Status } from './api';
import { chatCapabilities } from './chat-capabilities';
import { ChatHistory, historyPage, type HistoryPage } from './chat-history';
import { useChatModel } from './chat-model';
import { sessionMeasurement, sessionSize, useChatMeasurement } from './chat-measurement';
import { MarkdownContent } from './markdown-content';
import { Action, useMounted } from './controls';
import { historyRefreshes } from './history-refreshes';
import { snapshotReader } from './refresh-snapshot';
import { draftKey, removeSavedDraft, savedDraftRevision, useSessionDraft } from './session-drafts';
import { usePappaiEvent } from './use-pappai-event';
import { eventSession } from './chat-selection';
import './chat.css';

interface Props {
  catalog: Catalog;
  id: string;
  nodes: DirectoryNode[];
  user: string;
  sessionKey: string;
  newSession: boolean;
  onAccepted: () => void;
  lifecycle?: Status;
  permissionRevision?: number;
  startAgent?: () => Promise<void>;
}
const limit = 20;
type ContextMeasurement = {usedTokens:number; windowTokens:number | null; ratio:number | null};
type Activity = {status:'working' | 'idle'; sender?:string};

function contextMeasurement(value: unknown): ContextMeasurement | null {
  const snapshot = value as ContextMeasurement | null;
  if (!snapshot || !Number.isSafeInteger(snapshot.usedTokens) || snapshot.usedTokens < 0 ||
      (snapshot.windowTokens !== null && (!Number.isSafeInteger(snapshot.windowTokens) || snapshot.windowTokens < 1)) ||
      (snapshot.ratio !== null && (!Number.isFinite(snapshot.ratio) || snapshot.ratio < 0 || snapshot.ratio > 1))) return null;
  return snapshot;
}

export function ChatPanel({id, catalog, nodes, user, sessionKey, newSession, onAccepted, lifecycle, permissionRevision = 0, startAgent}: Props) {
  const capabilities = useMemo(() => chatCapabilities(catalog), [catalog]);
  const mounted = useMounted();
  const [history] = useState(() => new ChatHistory());
  const [revision, redraw] = useReducer(value => value + 1, 0);
  const [olderBusy, setOlderBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const messageDraftKey = draftKey(user, id, undefined, sessionKey);
  const [messageDraft, setInput] = useSessionDraft<string>(messageDraftKey);
  const input = messageDraft ?? '';
  const [details, setDetails] = useState<'session' | 'context'>();
  const [status, setStatus] = useState<Activity>();
  const [historyError, setHistoryError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [actionError, setActionError] = useState('');
  const [stopIssue, setStopIssue] = useState<string>();
  const [unseen, setUnseen] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState(0);
  useEffect(() => {
    if (!queuedNotice) return;
    const timer = setTimeout(() => setQueuedNotice(0), 2500);
    return () => clearTimeout(timer);
  }, [queuedNotice]);
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const anchor = useRef<{element: Element; top: number} | null>(null);
  const agentName = nodes.find(node => node.id === id)?.name || id;
  const stopped = lifecycle === 'stopped' || lifecycle === 'error';
  const unavailable = stopped || lifecycle === 'stopping';
  const readyForMeasurement = history.initialized || Boolean(historyError);
  const modelSettings = useChatModel(id, catalog, unavailable, permissionRevision, () => setDetails(undefined));
  const sessionState = useChatMeasurement(id, sessionKey, 'session', readyForMeasurement && !unavailable && !newSession && capabilities.session ? catalog['agent.session.get'].version : undefined,
    capabilities.sessionEvents, capabilities.clearSession, permissionRevision, sessionMeasurement);
  const contextState = useChatMeasurement(id, sessionKey, 'context', readyForMeasurement && !unavailable && !newSession && capabilities.context ? catalog['agent.session.context.get'].version : undefined,
    capabilities.contextEvents, capabilities.compact, permissionRevision, contextMeasurement);
  const context = contextState.snapshot;
  const session = sessionState.snapshot;
  const size = session?.sizeBytes;
  const sizeLabel = size == null ? 'Unknown' : sessionSize(size);
  const sessionOpen = details === 'session' && sessionState.visible;
  const contextOpen = details === 'context' && contextState.visible;
  const needsRefresh = modelSettings.needsRefresh || sessionState.needsRefresh || contextState.needsRefresh;
  const thinking = !unavailable && status?.status === 'working' && capabilities.status && capabilities.statusEvents;
  const appVersion = catalog['$.app.get']?.type === 'method' ? catalog['$.app.get'].version : undefined;
  const used = context?.usedTokens.toLocaleString() ?? '—';
  const windowSize = context?.windowTokens?.toLocaleString() ?? '—';
  const free = context && context.windowTokens !== null
    ? Math.max(0, context.windowTokens - context.usedTokens).toLocaleString() : '—';
  const historyVersion = catalog['agent.session.getHistory'].version;
  const statusVersion = catalog['agent.session.status.get']?.version;
  const read = useCallback((cursor: {before?: string; after?: string}) =>
    call(id, 'agent.session.getHistory', {session:sessionKey, limit, ...cursor}, historyVersion).then(historyPage), [id, sessionKey, historyVersion]);

  const readTail = useMemo(() => snapshotReader(async () => {
    let after = history.messages.at(-1)?.id;
    const fromLatest = !after;
    const pages: HistoryPage[] = [];
    let reset = false;
    const cursors = new Set([after]);
    for (;;) {
      let page: HistoryPage;
      try { page = await read(after ? {after} : {}); }
      catch (error) {
        // A cleared or replaced thread can invalidate the visible cursor.
        if (!after || pages.length || !/unknown history message id/i.test(errorMessage(error))) throw error;
        page = await read({});
        reset = true;
      }
      pages.push(page);
      if (!page.hasMoreAfter || !mounted.current) break;
      after = page.messages.at(-1)?.id;
      if (!after || cursors.has(after)) throw Error('Chat history returned a repeated cursor.');
      cursors.add(after);
    }
    return {pages, reset, fromLatest};
  }, ({pages, reset, fromLatest}) => {
    if (!mounted.current) return;
    const initial = !history.initialized;
    let added = 0;
    if (reset) { anchor.current = null; following.current = true; setUnseen(false); }
    for (const [index, page] of pages.entries()) {
      const replace = index === 0 && (fromLatest || reset);
      added += history.apply(page, replace ? 'initial' : 'newer');
    }
    if (!initial && added && !following.current) setUnseen(true);
    setHistoryError('');
    redraw();
  }), [history, read, mounted]);

  const refresh = useCallback(() => {
    if (newSession) return;
    void readTail().catch(error => { if (mounted.current) setHistoryError(errorMessage(error)); });
  }, [readTail, mounted, newSession]);
  const readStatus = useMemo(() => snapshotReader(
    () => call<Activity>(id, 'agent.session.status.get', {session:sessionKey}, statusVersion),
    result => {
      if (!['working','idle'].includes(result?.status) || (result.sender !== undefined && typeof result.sender !== 'string')) throw Error('The agent returned an invalid activity status.');
      if (mounted.current) { setStatus(result); setStatusError(''); }
    },
  ), [id, sessionKey, statusVersion, mounted]);
  const refreshStatus = useCallback(() => {
    if (capabilities.status && !unavailable && !newSession) void readStatus().catch(error => { if (mounted.current) setStatusError(errorMessage(error)); });
  }, [capabilities.status, readStatus, mounted, unavailable, newSession]);

  const historyUpdates = useMemo(() => historyRefreshes(refresh), [refresh, capabilities.historyEvents, unavailable]);
  usePappaiEvent({node:id, events:'agent.session.historyChanged'}, event => {
    if (eventSession(event.data, sessionKey)) historyUpdates.event();
  }, {
    disabled:!capabilities.historyEvents || unavailable || newSession, onSubscribed:historyUpdates.ready,
    onError:error => { setActionError(errorMessage(error)); historyUpdates.failed(); },
  });
  usePappaiEvent({node:id, events:'agent.session.status.updated'}, event => {
    if (!eventSession(event.data, sessionKey)) return;
    const activity = event.data as Activity | null;
    if ((activity?.status === 'working' || activity?.status === 'idle') && (activity.sender === undefined || typeof activity.sender === 'string')) setStatus(activity);
    refreshStatus();
  }, {disabled:!capabilities.statusEvents || unavailable, onSubscribed:refreshStatus,
    onError:error => { setStatusError(errorMessage(error)); refreshStatus(); }});
  usePappaiEvent({node:id,events:'agent.session.cleared'}, event => {
    if (!eventSession(event.data, sessionKey)) return;
    history.apply({messages:[],hasMoreBefore:false,hasMoreAfter:false},'initial');
    anchor.current = null;
    following.current = true;
    setUnseen(false);
    redraw();
    refresh();
    contextState.refresh();
    sessionState.refresh();
  }, {disabled:catalog['agent.session.cleared']?.type !== 'event'});
  useEffect(() => {
    if (unavailable) {
      setHistoryError('');
      setStatusError('');
      setStatus(undefined);
      return;
    }
    if (!capabilities.historyEvents) refresh();
    refreshStatus();
  }, [capabilities.historyEvents, refresh, refreshStatus, lifecycle, unavailable]);

  const readStopIssue = useMemo(() => snapshotReader(
    () => call<{lastIssue?:string | null}>(id, '$.app.get', {}, appVersion),
    result => { if (mounted.current) setStopIssue(result?.lastIssue ?? undefined); },
  ), [id, appVersion, mounted]);
  const refreshStopIssue = useCallback(() => {
    if (stopped && appVersion) void readStopIssue().catch(() => {
      // The node status still gives a fallback when issue details are unavailable.
    });
  }, [stopped, appVersion, readStopIssue]);
  const issueEvents = catalog['$.app.lastIssueChanged']?.type === 'event';
  usePappaiEvent({node:id,events:'$.app.lastIssueChanged'}, refreshStopIssue, {
    disabled:!stopped || !appVersion || !issueEvents, onSubscribed:refreshStopIssue, onError:refreshStopIssue,
  });
  useEffect(() => {
    if (!stopped) setStopIssue(undefined);
    else if (!issueEvents) refreshStopIssue();
  }, [stopped, issueEvents, refreshStopIssue]);

  useLayoutEffect(() => {
    const area = viewport.current;
    if (!area) return;
    if (anchor.current) {
      area.scrollTop += anchor.current.element.getBoundingClientRect().top - anchor.current.top;
      anchor.current = null;
    } else if (following.current) area.scrollTop = area.scrollHeight;
  }, [revision, contextOpen, sessionOpen, modelSettings.open, thinking, unavailable]);

  async function loadOlder() {
    if (olderBusy || !history.messages.length) return;
    setOlderBusy(true);
    try {
      const generation = history.generation;
      const page = await read({before:history.messages[0].id});
      if (!mounted.current || generation !== history.generation) return;
      const area = viewport.current;
      const visible = area && [...area.querySelectorAll('[data-message-id]')].find(element =>
        element.getBoundingClientRect().bottom > area.getBoundingClientRect().top);
      if (visible) anchor.current = {element:visible, top:visible.getBoundingClientRect().top};
      history.apply(page, 'older');
      redraw();
      setHistoryError('');
    } catch (error) { if (mounted.current) setHistoryError(errorMessage(error)); }
    finally { if (mounted.current) setOlderBusy(false); }
  }

  async function send() {
    if (!input.trim() || sending || (!history.initialized && !newSession) || unavailable) return;
    const draftRevision = savedDraftRevision(messageDraftKey);
    setSending(true);
    setActionError('');
    try {
      const result = await call<{accepted:boolean; messageId?:string}>(id, 'agent.session.sendMessage', {session:sessionKey,input}, catalog['agent.session.sendMessage'].version);
      if (result?.accepted !== true || (result.messageId !== undefined && (typeof result.messageId !== 'string' || !result.messageId))) throw Error('The agent returned an invalid message acknowledgement.');
      removeSavedDraft(messageDraftKey, draftRevision);
      if (!mounted.current) return;
      onAccepted();
      if (result.messageId) history.acknowledge(result.messageId, input);
      else setQueuedNotice(current => current + 1);
      setInput(current => current === input ? undefined : current);
      redraw();
      refresh();
      refreshStatus();
    } catch (error) {
      if (mounted.current) setActionError(errorMessage(error));
    } finally { if (mounted.current) setSending(false); }
  }

  async function interrupt() {
    setStopping(true); setActionError('');
    try { await call(id, 'agent.session.interrupt', {session:sessionKey}, catalog['agent.session.interrupt'].version); refreshStatus(); }
    catch (error) { if (mounted.current) setActionError(errorMessage(error)); }
    finally { if (mounted.current) setStopping(false); }
  }

  function senderLabel(sender?: string) { return nodes.find(node => node.id === sender)?.name || sender; }

  function eventBody(text: string, sender?: string) {
    const newline = text.indexOf('\n');
    const title = newline < 0 ? text : text.slice(0, newline);
    const label = senderLabel(sender);
    const summary = <>{title || 'Event'}{label && <span className="chat-event-source"> · {label}</span>}</>;
    return newline < 0 ? <strong className="chat-sender">{summary}</strong> :
      <details className="chat-event"><summary>{summary}</summary><pre>{text.slice(newline + 1)}</pre></details>;
  }

  return <section id="chat" aria-label="Agent chat">
    <div className="chat-timeline" ref={viewport} onScroll={event => {
      const area = event.currentTarget;
      following.current = area.scrollHeight - area.scrollTop - area.clientHeight < 32;
      if (following.current) setUnseen(false);
    }}>
      {history.hasOlder && <button className="secondary chat-older" type="button" disabled={olderBusy} onClick={loadOlder}>Load older messages</button>}
      {!history.messages.length && <p className="chat-empty">{newSession ? 'Send the first message to start this chat.' :
        history.initialized ? 'No messages yet.' : historyError || unavailable ? '' : 'Loading history…'}</p>}
      {history.messages.map(message => <article className="chat-message" key={message.id} data-role={message.role} data-message-id={message.id}>
        {message.role === 'event' || message.role === 'method' ? eventBody(message.text, message.sender) : <>
          <strong className="chat-sender">{message.role === 'assistant' ? agentName : senderLabel(message.sender) || 'User'}</strong>
          {message.role === 'assistant' ? <MarkdownContent text={message.text}/> : <div className="chat-text">{message.text}</div>}
        </>}
        {message.truncated && <small>Message truncated</small>}
      </article>)}
      {Array.from(history.pending, ([messageId, text]) => <article key={messageId} className="chat-message" data-role="user" data-queued>
        <strong className="chat-sender">{senderLabel(user)} · Queued</strong><div className="chat-text">{text}</div>
      </article>)}
      {thinking && <div className="chat-state">
        <span className="chat-activity" role="status">Thinking…</span>
        {capabilities.interrupt && <button className="secondary" type="button" disabled={stopping} onClick={interrupt}>Cancel</button>}
      </div>}
    </div>
    {unseen && <button className="chat-new" onClick={() => {
      following.current = true;
      if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
      setUnseen(false);
    }}>New messages ↓</button>}
    {queuedNotice > 0 && <small role="status" className="chat-notice">Queued</small>}
    {[historyError, statusError, actionError].filter(Boolean).map((message, index) => <p role="alert" key={index}>{message}</p>)}
    {historyError && <button type="button" className="secondary chat-retry" aria-label="Refresh chat" onClick={refresh}>Retry</button>}
    <div className="chat-composer">
      {unavailable ? <div className="chat-unavailable">
        <div role="status">
          <strong>{lifecycle === 'stopping' ? 'Agent is stopping…' : lifecycle === 'error' ? 'Agent failed' : 'Agent is stopped'}</strong>
          {stopped && stopIssue && <p>{lifecycle === 'stopped' ? 'Last issue: ' : ''}{stopIssue}</p>}
        </div>
        {stopped && startAgent && <Action className="secondary" run={startAgent} feedback={setActionError}>Start</Action>}
      </div> : sessionOpen ? <div id="chat-session-details" className="chat-detail-panel">
        <dl>
          <div className="chat-model-row"><dt>Session size</dt>
            <dd>{sizeLabel}{size != null && size >= 1024 && ` (${size.toLocaleString()} B)`}</dd>
            <dd className="chat-model-actions">{session && sessionState.canAct && <Action className="secondary"
              run={async () => {
                if (!window.confirm('Clear this session and its conversation history?')) return;
                await call(id, 'agent.session.clear', {session:sessionKey}, catalog['agent.session.clear'].version);
                sessionState.refresh();
                contextState.refresh();
                refresh();
              }} feedback={setActionError}>Clear</Action>}</dd>
          </div>
          <div className="chat-model-row"><dt>Started at</dt><dd>{session?.startedAt ? new Date(session.startedAt).toLocaleString() : '—'}</dd>
            <dd className="chat-model-actions"><button type="button" className="secondary" onClick={() => setDetails(undefined)}>Cancel</button></dd>
          </div>
        </dl>
      </div> : contextOpen ? <div id="chat-context-details" className="chat-detail-panel">
        <dl>
          <div className="chat-model-row"><dt>Context used</dt><dd>{used}</dd>
            <dd className="chat-model-actions">{contextState.canAct && <Action className="secondary chat-compact"
              run={async () => { await call(id, 'agent.session.context.compact', {session:sessionKey}, catalog['agent.session.context.compact'].version); contextState.refresh(); }}
              feedback={setActionError}>Compact</Action>}</dd>
          </div>
          <div className="chat-model-row"><dt>Context window</dt><dd>{windowSize}</dd>
            <dd className="chat-model-actions"><button type="button" className="secondary" onClick={() => setDetails(undefined)}>Cancel</button></dd>
          </div>
        </dl>
      </div> : modelSettings.open ? modelSettings.editor : <form id="send-message" onSubmit={event => { event.preventDefault(); void send(); }}>
        <textarea id="message" rows={3} value={input} placeholder="Message to agent" aria-label="Message to agent"
          onChange={event => setInput(event.target.value || undefined)}
          onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }}/>
        <button type="submit" className="chat-send" aria-label={sending ? 'Sending message' : 'Send message'}
          title="Send message" disabled={!input.trim() || sending || (!history.initialized && !newSession) || unavailable}>➤</button>
      </form>}
      {!unavailable && (modelSettings.modelStatus || sessionState.visible || contextState.visible) && <div className="chat-composer-status">
        {modelSettings.modelStatus}
        {modelSettings.modelStatus && sessionState.visible && <span className="chat-status-divider" aria-hidden="true"/>}
        {sessionState.visible && <button type="button" className="chat-session-summary" aria-expanded={sessionOpen}
          aria-controls={sessionOpen ? 'chat-session-details' : undefined} aria-label="Session details" title="Session details"
          onClick={() => { modelSettings.close(); setDetails(sessionOpen ? undefined : 'session'); }}>
          {session ? sizeLabel : 'No session'}
        </button>}
        {(modelSettings.modelStatus || sessionState.visible) && contextState.visible && <span className="chat-status-divider" aria-hidden="true"/>}
        {contextState.visible && <button type="button" className="chat-context-bar" aria-expanded={contextOpen}
          aria-label="Context details" title={'Context: ' + used + ' used / ' + free + ' free'}
          onClick={() => { modelSettings.close(); setDetails(contextOpen ? undefined : 'context'); }}>
          <span className="chat-context-track"><span style={{width: (context?.ratio ?? 0) * 100 + '%'}} /></span>
        </button>}
        {needsRefresh && <button type="button" className="chat-details-refresh"
          aria-label="Refresh agent details" title="Refresh agent details" onClick={() => {
            if (modelSettings.modelStatus) modelSettings.refresh();
            if (sessionState.visible) sessionState.refresh();
            if (contextState.visible) contextState.refresh();
          }}>↻</button>}
      </div>}
    </div>
  </section>;
}
