import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';
import { ChatDiagram } from './markdown-diagram';
import { panelConnectionKey } from './api';
import { workspaceFileUrl } from '../logic/markdown-links';
import './markdown-content.css';

// Paths under /workspace open through the file API as the tab's identity (v1 served them at /files/workspace).
const workspaceUrl = (target: unknown) => workspaceFileUrl(target, panelConnectionKey());

const components: Components = {
  pre({children, node}) {
    const [feedback, setFeedback] = useState('');
    const child = node?.children[0];
    const code = child?.type === 'element' && child.children[0]?.type === 'text' ? child.children[0].value : '';
    const fallback = <div className="chat-code">
      <button type="button" className="secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(code.replace(/\n$/, '')); setFeedback('Copied'); }
        catch { setFeedback('Copy failed'); }
      }}>{feedback || 'Copy code'}</button>
      <pre>{children}</pre>
    </div>;
    const classes = child?.type === 'element' && child.tagName === 'code' ? child.properties.className : undefined;
    return Array.isArray(classes) && classes.includes('language-mermaid')
      ? <ChatDiagram source={code} fallback={fallback} /> : fallback;
  },
  img({src, alt}) {
    const url = workspaceUrl(src);
    const [failedUrl, setFailedUrl] = useState<string>();
    if (!url || url === failedUrl) return <span>{alt}</span>;
    return <img src={url} alt={alt} loading="lazy" decoding="async" onError={() => setFailedUrl(url)}/>;
  },
  a({href, children}) {
    if (!href) return <>{children}</>;
    const url = workspaceUrl(href) ?? href;
    return <a href={url} target="_blank" rel="noopener noreferrer">{children}</a>;
  },
};

export function MarkdownContent({text, id}: {text:string; id?:string}) {
  return <div id={id} className="markdown-content">
    <Markdown remarkPlugins={[remarkGfm]} components={components} skipHtml>{text}</Markdown>
  </div>;
}
