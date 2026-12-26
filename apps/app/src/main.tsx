// Must stay the first import (see trusted-types.ts).
import './trusted-types.ts';
import './styles.css';

import { startErrorReporting } from '@mc/ui/observability';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { AppProviders } from './app/providers.tsx';
import { captureInstallPrompt } from './lib/install.ts';
import { listenForPushMessages } from './lib/push-inbox.ts';

// Android fires `beforeinstallprompt` once and early — keep it for onboarding's install page (07 A1).
captureInstallPrompt();
// A notification tapped while the app starts: the worker's message comes before there is a screen (F124).
listenForPushMessages();

const container = document.getElementById('root');
if (!container) throw new Error('#root element missing from index.html');

createRoot(container).render(
  <StrictMode>
    <AppProviders />
  </StrictMode>,
);

// Sentry only when a DSN was built in (validated by parseClientEnv); loaded lazily after first paint (T0.13).
const dsn: unknown = import.meta.env['VITE_PUBLIC_SENTRY_DSN'];
startErrorReporting({ dsn: typeof dsn === 'string' ? dsn : undefined, app: 'app' });
