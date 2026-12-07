// Fonts are bundled so the app needs no font server and works offline.
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/inter';
import { toCss } from '@chatmail/tokens';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Backend } from './backend/backend.ts';
import './styles.css';

// Design tokens → CSS custom properties. Edit packages/tokens/src/tokens.ts to change the look.
const tokens = document.createElement('style');
tokens.id = 'cm-tokens';
tokens.textContent = toCss();
document.head.prepend(tokens);

const root = createRoot(document.getElementById('root')!);

Backend.create()
  .then((backend) =>
    root.render(
      <StrictMode>
        <App backend={backend} />
      </StrictMode>,
    ),
  )
  .catch((e: unknown) => {
    root.render(<pre style={{ padding: 24, whiteSpace: 'pre-wrap' }}>Could not start: {e instanceof Error ? e.stack : String(e)}</pre>);
  });
