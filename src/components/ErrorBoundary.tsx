'use client';

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Card, Button } from '@/components/kit';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('CRM Page ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Card className="p-8 max-w-lg mx-auto my-10 text-center space-y-4" data-testid="page-error-boundary">
          <div className="w-12 h-12 rounded-2xl bg-[#E15B63]/10 text-[#E15B63] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#1C2433]">Unable to display this view</h2>
            <p className="text-xs text-[#778196] break-words">{this.state.errorMessage}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <Button
              size="sm"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              data-testid="error-boundary-retry"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Try again
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.location.reload()}
            >
              Reload page
            </Button>
          </div>
        </Card>
      );
    }

    return this.props.children;
  }
}
