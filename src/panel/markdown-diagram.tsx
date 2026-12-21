import {useEffect, useState, useSyncExternalStore, type ReactNode} from 'react';
import {getResolvedTheme, subscribeTheme} from './theme';

// Mermaid charts calculate series colors from hex values before rendering the sandboxed SVG.
const themes = {
  light: {bg:'#fff', fg:'#202d32', line:'#58686b', accent:'#116b61', surface:'#e2eeeb'},
  dark: {bg:'#242d31', fg:'#e0e9e9', line:'#a9b8ba', accent:'#83d2bd', surface:'#25443f'},
};

async function renderDiagram(source: string, theme: ReturnType<typeof getResolvedTheme>) {
  if (source.length > 10_000) throw Error('Diagram too large');
  const [{renderMermaidSVG}, {default:purify}] = await Promise.all([
    import('beautiful-mermaid'), import('dompurify'),
  ]);
  const svg = purify.sanitize(renderMermaidSVG(source, {...themes[theme], font:'system-ui'}), {
    USE_PROFILES:{svg:true,svgFilters:true},
    FORBID_TAGS:['a','image','foreignObject','script','animate','animateMotion','animateTransform','set'],
  });
  const image = new DOMParser().parseFromString(svg,'image/svg+xml').documentElement;
  const [, , width, height] = (image.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
  if (image.localName !== 'svg' || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    throw Error('Invalid diagram dimensions');
  // The frame applies its resource policy before parsing any generated markup.
  const frame = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>:root{color-scheme:${theme}}body{margin:0}svg{display:block;width:100%;height:auto}</style>
</head><body>${svg}</body></html>`;
  return {frame,width,height};
}

export function ChatDiagram({source, fallback}: {source:string; fallback:ReactNode}) {
  const theme = useSyncExternalStore(subscribeTheme, getResolvedTheme);
  const [result, setResult] = useState<{source:string; diagram?:Awaited<ReturnType<typeof renderDiagram>>}>();
  useEffect(() => {
    let cancelled = false;
    void renderDiagram(source, theme).then(
      diagram => { if (!cancelled) setResult({source,diagram}); },
      () => { if (!cancelled) setResult({source}); },
    );
    return () => { cancelled = true; };
  }, [source, theme]);

  if (result?.source !== source) return <small role="status">Rendering diagram…</small>;
  if (!result.diagram) return fallback;
  const {frame,width,height} = result.diagram;
  return <iframe className="chat-diagram" title="Mermaid diagram" sandbox="" srcDoc={frame}
    style={{maxWidth:width,aspectRatio:width + ' / ' + height}} />;
}
