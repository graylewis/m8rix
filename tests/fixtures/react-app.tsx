import { M8rix, type M8rixProps } from '@graylewis/m8rix-react';
import type { M8rix as Core } from '@graylewis/m8rix';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

// The tests drive this app through `window.app`.
interface Api {
  matrix: Core | null;
  events: string[];
  set(props: Partial<M8rixProps> & { child?: 'red' | 'blue' | 'none'; mounted?: boolean }): void;
  serverHtml(): string;
}
declare global {
  interface Window { app: Api; }
}

const child = (kind: 'red' | 'blue') => (
  <svg viewBox="0 0 48 32">
    <rect width="48" height="32" fill={kind === 'red' ? '#f00' : '#00f'} />
  </svg>
);

function App() {
  const [state, setState] = useState<Parameters<Api['set']>[0]>({ child: 'red', mounted: true });
  window.app.set = (next) => setState((s) => ({ ...s, ...next }));
  const { child: kind = 'red', mounted = true, ...props } = state;
  if (!mounted) return null;
  return (
    <M8rix
      cols={48} rows={32} maxPixelRatio={1} glow={0} adaptive={false}
      {...props}
      ref={(matrix) => void (window.app.matrix = matrix)}
      onReady={() => window.app.events.push('ready')}
      onError={({ error }) => window.app.events.push(`error: ${error.message}`)}
    >
      {kind === 'none' ? null : child(kind)}
    </M8rix>
  );
}

window.app = {
  matrix: null,
  events: [],
  set: () => {},
  serverHtml: () => renderToString(<M8rix cols={48} rows={32}>{child('red')}</M8rix>),
};

createRoot(document.getElementById('stage')!).render(<StrictMode><App /></StrictMode>);
