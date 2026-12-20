import React, { Component, ErrorInfo, ReactNode } from 'react';
import { reportClientError } from '../services/errorTelemetry';
import { applyAppUpdateNow, isChunkLoadErrorMessage } from '../utils/appUpdateManager';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  resetKey?: string | number;
  compact?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] Uncaught error:', error, errorInfo);
    void reportClientError(error, {
      source: 'ErrorBoundary',
      componentStack: errorInfo?.componentStack || undefined,
    });
    const msg = error?.message || '';
    if (this.isChunkLoadError(msg)) {
      this.recoverFromStaleAsset();
      return;
    }
    if (msg.includes('INTERNAL ASSERTION FAILED') || msg.includes('b815') || msg.includes('ca9')) {
      const lastRecovery = Number(sessionStorage.getItem('last_assertion_recovery') || '0');
      if (Date.now() - lastRecovery > 8000) {
        sessionStorage.setItem('last_assertion_recovery', String(Date.now()));
        this.clearFirestoreCacheAndReload();
      }
    }
  }

  private isChunkLoadError = (msg: string) => isChunkLoadErrorMessage(msg);

  private recoverFromStaleAsset = (forceReload: boolean = false) => {
    const key = 'mitrixo_chunk_reload_at';
    const lastReload = Number(sessionStorage.getItem(key) || '0');
    if (!forceReload && Date.now() - lastReload <= 8000) return;
    sessionStorage.setItem(key, String(Date.now()));
    void applyAppUpdateNow();
  };

  private clearFirestoreCacheAndReload = () => {
    try {
      if (window.indexedDB && window.indexedDB.databases) {
        window.indexedDB.databases().then((dbs) => {
          if (Array.isArray(dbs)) {
            dbs.forEach((db) => {
              if (db.name && db.name.includes('firestore')) {
                try { window.indexedDB.deleteDatabase(db.name); } catch(e) {}
              }
            });
          }
          window.location.reload();
        }).catch(() => window.location.reload());
        return;
      }
    } catch (e) {}
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      const isChunkError = this.isChunkLoadError(this.state.error?.message || '');

      if (this.props.compact) {
        if (isChunkError) {
          return (
            <div className="rounded-2xl border border-emerald-500/30 bg-card p-6 sm:p-8 my-4 text-center space-y-4 shadow-sm">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-500/15 mx-auto">
                <svg className="w-6 h-6 text-emerald-500 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </div>
              <h2 className="text-lg font-semibold text-foreground">Updating to the latest version…</h2>
              <p className="text-sm text-muted-foreground max-w-md mx-auto">
                A newer release was deployed while this tab was open. Refreshing with clean assets now.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => this.recoverFromStaleAsset(true)}
                  className="inline-flex items-center px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer"
                >
                  Refresh Now
                </button>
              </div>
            </div>
          );
        }

        return (
          <div className="rounded-2xl border border-destructive/30 bg-card p-6 sm:p-8 my-4 text-center space-y-4 shadow-sm">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/20 mx-auto">
              <svg className="w-6 h-6 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.268 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <h2 className="text-lg font-semibold text-foreground">This section hit an unexpected error</h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              {this.state.error?.message || 'An unexpected error occurred in this view.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, error: null })}
                className="inline-flex items-center px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => this.recoverFromStaleAsset(true)}
                className="inline-flex items-center px-4 py-2 rounded-md border border-border bg-background text-foreground text-sm font-medium hover:bg-muted transition-colors cursor-pointer"
              >
                Reload Page
              </button>
            </div>
          </div>
        );
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-4">
          <div className="max-w-md w-full text-center space-y-4">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-red-100 dark:bg-red-900/20 mx-auto">
              <svg className="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.268 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <h2 className="text-xl font-semibold text-foreground">
              {isChunkError ? 'Updating to the latest version…' : 'Something went wrong'}
            </h2>
            <p className="text-sm text-muted-foreground">
              {isChunkError
                ? 'A newer release was deployed while this tab was open. Refreshing with clean assets now.'
                : (this.state.error?.message || 'An unexpected error occurred.')}
            </p>
            <button
              type="button"
              onClick={() => this.recoverFromStaleAsset(true)}
              className="inline-flex items-center px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer"
            >
              {isChunkError ? 'Refresh Now' : 'Reload Page'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
