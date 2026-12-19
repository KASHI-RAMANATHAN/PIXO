import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application error caught:', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendlyMessage = 'We encountered a problem saving or loading your data. Please reload and try again.';
    try {
      const parsed = JSON.parse(this.state.message);
      if (parsed?.error && String(parsed.error).includes('Quota exceeded')) {
        friendlyMessage =
          'Your database reached its daily free-tier quota limit. Quota resets automatically at midnight Pacific time.';
      } else if (parsed?.error && String(parsed.error).toLowerCase().includes('permission')) {
        friendlyMessage =
          'Access was denied by security rules. Please ensure you are signed in with a verified Google account.';
      }
    } catch {
      // keep friendly default message
    }

    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E2E8F0] rounded-xl p-8">
          <p className="text-xs font-medium text-[#B91C1C] mb-2">Session interrupted</p>
          <h1 className="font-display text-2xl font-bold text-[#0B1220] tracking-tight mb-3">
            Unable to complete this action
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed mb-6">{friendlyMessage}</p>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#0B1220] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" />
            Reload ClearDue
          </button>
        </div>
      </div>
    );
  }
}
