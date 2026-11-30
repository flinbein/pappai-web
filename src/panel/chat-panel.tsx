import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { call, errorMessage } from './api';
import type { Catalog, DirectoryNode } from './api';
import { chatCapabilities } from './chat-capabilities';
import { ChatHistory, historyPage, type HistoryPage } from './chat-history';
import { ChatMarkdown } from './chat-markdown';
import { useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';
import { usePappaiEvent } from './use-pappai-event';
import './chat.css';

interface Props { id: string; catalog: Catalog; nodes: DirectoryNode[]; user: string }
const limit = 20;
type ContextMeasurement = {usedTokens:number; windowTokens:number | null; ratio:number | null};
type Activity = {status:'working' | 'idle'; sender?:string};

export function ChatPanel({id, catalog, nodes, user}: Props) {
  const capabilities = useMemo(() => chatCapabilities(catalog), [catalog]);
  const mounted = useMounted();
  const [history] = useState(() => new ChatHistory());
  const [revision, redraw] = useReducer(value => value + 1, 0);
  const [olderBusy, setOlderBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [input, setInput] = useState('');
  const [context, setContext] = useState<ContextMeasurement | null>(null);
  const [status, setStatus] = useState<Activity>();
  const [historyError, setHistoryError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [actionError, setActionError] = useState('');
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
  const historyVersion = catalog['agent.getHistory'].version;
  const statusVersion = catalog['agent.status.get']?.version;
  const read = useCallback((cursor: {before?: string; after?: string}) =>
    call(id, 'agent.getHistory', {limit, ...cursor}, historyVersion).then(historyPage), [id, historyVersion]);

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
    void readTail().catch(error => { if (mounted.current) setHistoryError(errorMessage(error)); });
  }, [readTail, mounted]);
  const readStatus = useMemo(() => snapshotReader(
    () => call<Activity>(id, 'agent.status.get', {}, statusVersion),
    result => {
      if (!['working','idle'].includes(result?.status) || (result.sender !== undefined && typeof result.sender !== 'string')) throw Error('The agent returned an invalid activity status.');
      if (mounted.current) { setStatus(result); setStatusError(''); }
    },
  ), [id, statusVersion, mounted]);
  const refreshStatus = useCallback(() => {
    if (capabilities.status) void readStatus().catch(error => { if (mounted.current) setStatusError(errorMessage(error)); });
  }, [capabilities.status, readStatus, mounted]);

  usePappaiEvent({node:id, events:'agent.historyChanged'}, refresh, {
    disabled:!capabilities.historyEvents, onSubscribed:refresh,
    onError:error => { setActionError(errorMessage(error)); refresh(); },
  });
  usePappaiEvent({node:id, events:'agent.status.updated'}, event => {
    const activity = event.data as Activity | null;
    if ((activity?.status === 'working' || activity?.status === 'idle') && (activity.sender === undefined || typeof activity.sender === 'string')) setStatus(activity);
    refreshStatus();
  }, {disabled:!capabilities.statusEvents, onSubscribed:refreshStatus,
    onError:error => { setStatusError(errorMessage(error)); refreshStatus(); }});
  const contextVersion = catalog['agent.context.get']?.type === 'method' ? catalog['agent.context.get'].version : undefined;
  const contextEvents = catalog['agent.context.updated']?.type === 'event';
  const readContext = useMemo(() => snapshotReader(
    () => call<ContextMeasurement | null>(id, 'agent.context.get', {}, contextVersion),
    result => { if (mounted.current) setContext(result); },
  ), [id, contextVersion, mounted]);
  const refreshContext = useCallback(() => {
    if (contextVersion) void readContext().catch(() => {
      // Receiving context events and calling context.get have separate permissions.
    });
  }, [contextVersion, readContext]);
  usePappaiEvent({node:id, events:'agent.context.updated'}, event => {
    setContext((event.data as {current?:ContextMeasurement | null} | null)?.current ?? null);
    refreshContext();
  }, {disabled:!contextEvents, onSubscribed:refreshContext, onError:refreshContext});
  useEffect(() => {
    setContext(null);
    if (!contextEvents) refreshContext();
  }, [id, contextEvents, refreshContext]);
  const lifecycle = nodes.find(node => node.id === id)?.status;
  useEffect(() => { refresh(); refreshStatus(); }, [refresh, refreshStatus, lifecycle]);

  useLayoutEffect(() => {
    const area = viewport.current;
    if (!area) return;
    if (anchor.current) {
      area.scrollTop += anchor.current.element.getBoundingClientRect().top - anchor.current.top;
      anchor.current = null;
    } else if (following.current) area.scrollTop = area.scrollHeight;
  }, [revision]);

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
    if (!input.trim() || sending || !history.initialized) return;
    setSending(true);
    setActionError('');
    try {
      const result = await call<{accepted:boolean; messageId?:string}>(id, 'agent.sendMessage', {input}, catalog['agent.sendMessage'].version);
      if (!mounted.current) return;
      if (result?.accepted !== true || (result.messageId !== undefined && (typeof result.messageId !== 'string' || !result.messageId))) throw Error('The agent returned an invalid message acknowledgement.');
      if (result.messageId) history.acknowledge(result.messageId, input);
      else setQueuedNotice(current => current + 1);
      setInput(current => current === input ? '' : current);
      redraw();
      refresh();
      refreshStatus();
    } catch (error) {
      if (mounted.current) setActionError(errorMessage(error));
    } finally { if (mounted.current) setSending(false); }
  }

  async function interrupt() {
    setStopping(true); setActionError('');
    try { await call(id, 'agent.interrupt', {}, catalog['agent.interrupt'].version); refreshStatus(); }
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
    <header className="chat-header"><h2>Chat</h2>
      {status && (capabilities.status || capabilities.statusEvents) && <span role="status" className="chat-activity" data-status={status.status}>{status.status === 'working' ? (status.sender ? 'Working · ' + senderLabel(status.sender) : 'Working') : 'Idle'}</span>}
      {(contextVersion || contextEvents) && <small title={context?.windowTokens
        ? context.usedTokens.toLocaleString() + ' / ' + context.windowTokens.toLocaleString() + ' tokens'
        : 'Model context usage'}>
        Context {context?.ratio != null ? new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1}).format(context.ratio)
          : context ? context.usedTokens.toLocaleString() + ' tokens' : '—'}
      </small>}
      {capabilities.interrupt && <button className="secondary" type="button" disabled={stopping || status?.status === 'idle'} onClick={interrupt}>Interrupt</button>}
      <button type="button" className="secondary" aria-label="Refresh chat" onClick={() => { refresh(); refreshStatus(); }}>Refresh</button>
    </header>
    <div className="chat-timeline" ref={viewport} onScroll={event => {
      const area = event.currentTarget;
      following.current = area.scrollHeight - area.scrollTop - area.clientHeight < 32;
      if (following.current) setUnseen(false);
    }}>
      {history.hasOlder && <button className="secondary chat-older" type="button" disabled={olderBusy} onClick={loadOlder}>Load older messages</button>}
      {!history.messages.length && <p className="chat-empty">{history.initialized ? 'No messages yet.' : historyError ? '' : 'Loading history…'}</p>}
      {history.messages.map(message => <article className="chat-message" key={message.id} data-role={message.role} data-message-id={message.id}>
        {message.role === 'event' ? eventBody(message.text, message.sender) : <>
          <strong className="chat-sender">{message.role === 'assistant' ? 'Assistant' : senderLabel(message.sender) || 'User'}</strong>
          {message.role === 'assistant' ? <ChatMarkdown text={message.text}/> : <div className="chat-text">{message.text}</div>}
        </>}
        {message.truncated && <small>Message truncated</small>}
      </article>)}
      {Array.from(history.pending, ([messageId, text]) => <article key={messageId} className="chat-message" data-role="user" data-queued>
        <strong className="chat-sender">{senderLabel(user)} · Queued</strong><div className="chat-text">{text}</div>
      </article>)}
    </div>
    {unseen && <button className="chat-new" onClick={() => {
      following.current = true;
      if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
      setUnseen(false);
    }}>New messages ↓</button>}
    {queuedNotice > 0 && <small role="status" className="chat-notice">Queued</small>}
    {[historyError, statusError, actionError].filter(Boolean).map((message, index) => <p role="alert" key={index}>{message}</p>)}
    <form id="send-message" onSubmit={event => { event.preventDefault(); void send(); }}>
      <label htmlFor="message">Message</label>
      <textarea id="message" rows={3} value={input} onChange={event => setInput(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }}/>
      <button type="submit" disabled={!input.trim() || sending || !history.initialized}>{sending ? 'Sending…' : 'Send message'}</button>
    </form>
  </section>;
}
