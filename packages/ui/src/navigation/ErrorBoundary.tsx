import { Component, type ReactNode } from 'react';

import { reportError } from '../observability/errors.ts';

export interface ErrorBoundaryProps {
  readonly fallback: (props: { readonly reset: () => void }) => ReactNode;
  readonly children: ReactNode;
}

/**
 * One broken part never blanks the whole app: the navigator puts it around every screen, the apps around the flows that
 * run before the first screen (their code loads on demand, and a patchy network can lose it).
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  /** Sends the error to Sentry when reporting is on (T0.13); the screen shows the friendly fallback. */
  override componentDidCatch(error: unknown): void {
    reportError(error);
  }

  override render() {
    if (this.state.failed) {
      return this.props.fallback({
        reset: () => {
          this.setState({ failed: false });
        },
      });
    }
    return this.props.children;
  }
}
