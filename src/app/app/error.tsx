'use client';

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Card, Button } from '@/components/kit';

export default function AppSegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <Card className="p-8 max-w-lg w-full text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[#E15B63]/10 text-[#E15B63] flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#1C2433]">Something went wrong</h2>
          <p className="text-xs text-[#778196] break-words">
            {error?.message || 'The page encountered an unexpected error.'}
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" onClick={() => reset()}>
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </Button>
          <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </Card>
    </div>
  );
}
