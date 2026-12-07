'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, AlertCircle } from 'lucide-react';
import { Card, Button } from '@/components/kit';

import OverviewView from '@/views/Overview';
import { LeadsView } from '@/views/Leads';
import { CustomersView } from '@/views/Customers';
import { TasksView, RemindersView, NotesView } from '@/views/Work';
import CalendarView from '@/views/Calendar';
import MarketingView from '@/views/Marketing';
import { TelecallingView } from '@/views/Telecalling';
import EmployeesView from '@/views/Employees';
import ChatView from '@/views/Chat';
import { AIAssistantView } from '@/views/AI';
import ReportsView from '@/views/Reports';
import IntegrationsView from '@/views/Integrations';
import SupportView from '@/views/Support';
import SettingsView, { WhiteLabelView, SubscriptionView } from '@/views/Settings';
import { useStore } from '@/lib/store';

interface PageProps {
  params: {
    page: string;
  };
}

// Pages only Admins/Developers can access
const ADMIN_ONLY_PAGES = [
  'customers',
  'marketing',
  'employees',
  'ai-assistant',
  'reports',
  'integrations',
  'support',
  'subscription',
  'settings',
  'white-label',
];

const DEVELOPER_ONLY_PAGES = ['integrations', 'white-label'];

function RoleGuard({ page, children }: { page: string; children: React.ReactNode }) {
  const store = useStore();
  const { state, loading } = store;
  const router = useRouter();
  const role = state.session?.role;

  useEffect(() => {
    if (loading) return;
    if (!state.session) {
      if (!state.syncError) {
        router.replace('/login');
      }
      return;
    }
    if (role && role !== 'Developer' && DEVELOPER_ONLY_PAGES.includes(page)) {
      router.replace(role === 'Caller' ? '/app/leads' : '/app/overview');
    } else if (role && role !== 'Admin' && role !== 'Developer' && ADMIN_ONLY_PAGES.includes(page)) {
      router.replace('/app/leads');
    }
  }, [loading, state.session, state.syncError, role, page, router]);

  if (loading) {
    return (
      <div className="space-y-4 py-4" data-testid="workspace-loading">
        <div className="h-8 w-56 rounded-xl bg-white/60 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-2xl bg-white/60 animate-pulse" />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-white/60 animate-pulse" />
      </div>
    );
  }

  if (!state.session) {
    if (state.syncError) {
      return (
        <Card className="p-8 max-w-md mx-auto my-10 text-center space-y-4" data-testid="workspace-sync-error">
          <AlertCircle className="w-8 h-8 text-[#E15B63] mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#1C2433]">Unable to load workspace</h2>
            <p className="text-xs text-[#778196]">{state.syncError}</p>
          </div>
          <div className="flex justify-center gap-2">
            <Button size="sm" onClick={() => store.refresh()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </Button>
            <Button size="sm" variant="secondary" onClick={() => router.replace('/login')}>
              Sign in
            </Button>
          </div>
        </Card>
      );
    }
    return (
      <div className="py-16 text-center text-xs text-[#778196]" data-testid="workspace-redirecting">
        Redirecting to sign in…
      </div>
    );
  }

  if (role && role !== 'Developer' && DEVELOPER_ONLY_PAGES.includes(page)) {
    return (
      <div className="py-16 text-center text-xs text-[#778196]">
        Redirecting to your workspace…
      </div>
    );
  }
  if (role && role !== 'Admin' && role !== 'Developer' && ADMIN_ONLY_PAGES.includes(page)) {
    return (
      <div className="py-16 text-center text-xs text-[#778196]">
        Redirecting to Leads…
      </div>
    );
  }

  return <>{children}</>;
}

export default function DynamicAppPage({ params }: PageProps) {
  const page = params.page;

  let content: React.ReactNode;

  switch (page) {
    case 'overview':
      content = <OverviewView />;
      break;
    case 'leads':
      content = <LeadsView />;
      break;
    case 'customers':
      content = <CustomersView />;
      break;
    case 'tasks':
      content = <TasksView />;
      break;
    case 'calendar':
      content = <CalendarView />;
      break;
    case 'reminders':
      content = <RemindersView />;
      break;
    case 'marketing':
      content = <MarketingView />;
      break;
    case 'telecalling':
      content = <TelecallingView />;
      break;
    case 'employees':
      content = <EmployeesView />;
      break;
    case 'chat':
      content = <ChatView />;
      break;
    case 'notes':
      content = <NotesView />;
      break;
    case 'ai-assistant':
      content = <AIAssistantView />;
      break;
    case 'reports':
      content = <ReportsView />;
      break;
    case 'integrations':
      content = <IntegrationsView />;
      break;
    case 'support':
      content = <SupportView />;
      break;
    case 'subscription':
      content = <SubscriptionView />;
      break;
    case 'settings':
      content = <SettingsView />;
      break;
    case 'white-label':
      content = <WhiteLabelView />;
      break;
    default:
      content = <LeadsView />;
  }

  return <RoleGuard page={page}>{content}</RoleGuard>;
}
