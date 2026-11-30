import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

const components: Components = {
  pre({children, node}) {
    const [feedback, setFeedback] = useState('');
    const child = node?.children[0];
    const code = child?.type === 'element' && child.children[0]?.type === 'text' ? child.children[0].value : '';
    return <div className="chat-code">
      <button type="button" className="secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(code.replace(/\n$/, '')); setFeedback('Copied'); }
        catch { setFeedback('Copy failed'); }
      }}>{feedback || 'Copy code'}</button>
      <pre>{children}</pre>
    </div>;
  },
  img({alt}) { return <span>{alt}</span>; },
  a({href, children}) {
    if (!href) return <>{children}</>;
    const url = /^\/workspace(?:[/?#]|$)/.test(href) ? '/files' + href : href;
    return <a href={url} target="_blank" rel="noopener noreferrer">{children}</a>;
  },
};

export function ChatMarkdown({text}: {text: string}) {
  return <Markdown remarkPlugins={[remarkGfm]} components={components} skipHtml>{text}</Markdown>;
}
