import { Component, type ErrorInfo, type ReactNode } from 'react';
import { IconWarn } from './Icons';

interface State {
  error: Error | null;
}

/** Keeps a rendering bug in one page from blanking the whole command center. */
export class ErrorBoundary extends Component<{ children: ReactNode; onReset?: () => void }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ui] render error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="panel mx-auto mt-16 max-w-xl p-6">
        <div className="flex items-center gap-2 text-red-300">
          <IconWarn /> <span className="font-medium">This page hit an error</span>
        </div>
        <pre className="selectable mt-3 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-black/60 p-3 font-mono text-xs text-slate-400">
          {this.state.error.message}
        </pre>
        <p className="mt-3 text-sm text-slate-400">Your campaign data is safe — it lives in the local database.</p>
        <div className="mt-4 flex gap-2">
          <button
            className="btn-primary"
            onClick={() => {
              this.setState({ error: null });
              this.props.onReset?.();
            }}
          >
            Try again
          </button>
          <button className="btn-secondary" onClick={() => window.location.reload()}>
            Reload window
          </button>
        </div>
      </div>
    );
  }
}
