import { useLayoutEffect, useState } from 'react';
import { errorMessage, formatJSON, subscribePanelEvent } from './api';

const limit = 1000;

export function EventLog({ node, name }: { node: string; name: string }) {
  const [generation, setGeneration] = useState(0);
  return <section id="event-log" aria-labelledby="event-log-heading">
    <h3 id="event-log-heading">Events</h3>
    <button type="button" className="secondary" onClick={() => setGeneration(value => value + 1)}>Refresh</button>
    <EventEntries key={generation} node={node} name={name} />
  </section>;
}

function EventEntries({ node, name }: { node: string; name: string }) {
  const [entries, setEntries] = useState<unknown[]>([]);
  const [status, setStatus] = useState('Subscribing…');
  useLayoutEffect(() => {
    let active = true;
    let count = 0;
    let unsubscribe: (() => void) | undefined;
    const stop = () => {
      active = false;
      unsubscribe?.();
      unsubscribe = undefined;
    };
    const failed = (error: unknown) => {
      if (active) setStatus('Could not subscribe: ' + errorMessage(error));
    };
    try {
      unsubscribe = subscribePanelEvent({node, events:name}, event => {
        if (!active || event.from !== node || event.event !== name) return;
        count++;
        setEntries(previous => [...previous, event.data]);
        if (count === limit) {
          stop();
          setStatus('Showing a maximum of 1,000 events.');
        }
      }, () => {
        if (active) setStatus('Listening for events…');
      }, failed);
      if (!active) stop();
    } catch (error) {
      failed(error);
    }
    return stop;
  }, [node, name]);
  return <>
    <p role="status">{status}</p>
    {entries.length > 0 && <ol>{entries.map((data, index) => <li key={index}><pre>{formatJSON(data)}</pre></li>)}</ol>}
  </>;
}
