import { Suspense, lazy, useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { AuthScreen } from './components/AuthScreen';
import { AppShell } from './components/AppShell';
import { OpsSpotlightModal, type OpsDeskTab } from './components/OpsSpotlightModal';
import { AuthProvider, type NavSection, useAuth } from './context/AuthContext';

// Each screen is loaded on demand so the first visit only downloads the shell + current view.
const ApprovalsView = lazy(() => import('./views/ApprovalsView').then((m) => ({ default: m.ApprovalsView })));
const CoordinationView = lazy(() => import('./views/CoordinationView').then((m) => ({ default: m.CoordinationView })));
const DepartmentWorkspaceView = lazy(() => import('./views/DepartmentWorkspaceView').then((m) => ({ default: m.DepartmentWorkspaceView })));
const DocumentationView = lazy(() => import('./views/DocumentationView').then((m) => ({ default: m.DocumentationView })));
const ExecutiveDashboard = lazy(() => import('./views/ExecutiveDashboard').then((m) => ({ default: m.ExecutiveDashboard })));
const LoyaltyProgramView = lazy(() => import('./views/LoyaltyProgramView').then((m) => ({ default: m.LoyaltyProgramView })));
const MeetingsView = lazy(() => import('./views/MeetingsView').then((m) => ({ default: m.MeetingsView })));
const MilestonesView = lazy(() => import('./views/MilestonesView').then((m) => ({ default: m.MilestonesView })));
const OpsDeskView = lazy(() => import('./views/OpsDeskView').then((m) => ({ default: m.OpsDeskView })));
const TasksMatrixView = lazy(() => import('./views/TasksMatrixView').then((m) => ({ default: m.TasksMatrixView })));
const TeamSettingsView = lazy(() => import('./views/TeamSettingsView').then((m) => ({ default: m.TeamSettingsView })));

function ViewLoadingBar() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading view">
      <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
        <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
      </div>
    </div>
  );
}

function ManagementWorkspace() {
  const { loading, user } = useAuth();
  const [section, setSection] = useState<NavSection>('dashboard');

  useEffect(() => {
    const onNav = (evt: Event) => {
      const target = (evt as CustomEvent<NavSection>).detail;
      if (target) setSection(target);
    };
    window.addEventListener('inzan:navigate', onNav as EventListener);
    return () => window.removeEventListener('inzan:navigate', onNav as EventListener);
  }, []);
  const [opsDeskTab, setOpsDeskTab] = useState<OpsDeskTab>('weekly_plans');
  const [quickTaskTrigger, setQuickTaskTrigger] = useState(0);
  const [spotlightOpen, setSpotlightOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--background)] text-[var(--foreground)]">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin mx-auto" />
          <p className="text-xs text-[var(--muted-foreground)]">Loading INZAN Management OS...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const handleQuickNewTask = () => {
    setSection('tasks');
    setQuickTaskTrigger((n) => n + 1);
  };

  const handleNavigateOpsDesk = (tab: OpsDeskTab) => {
    setOpsDeskTab(tab);
    setSection('ops_desk');
  };

  return (
    <>
      <AppShell
        activeSection={section}
        onNavigate={setSection}
        onQuickNewTask={handleQuickNewTask}
        onOpenSpotlight={() => setSpotlightOpen(true)}
      >
        <Suspense fallback={<ViewLoadingBar />}>
        {section === 'dashboard' && (
          <ExecutiveDashboard
            onNavigate={setSection}
            onNavigateOpsDesk={handleNavigateOpsDesk}
            onOpenSpotlight={() => setSpotlightOpen(true)}
          />
        )}
        {section === 'ops_desk' && (
          <OpsDeskView activeTab={opsDeskTab} onTabChange={setOpsDeskTab} />
        )}
        {section === 'workspaces' && <DepartmentWorkspaceView />}
        {section === 'approvals' && <ApprovalsView />}
        {section === 'docs' && <DocumentationView />}
        {section === 'loyalty' && <LoyaltyProgramView />}
        {section === 'tasks' && <TasksMatrixView externalCreateTrigger={quickTaskTrigger} />}
        {section === 'milestones' && <MilestonesView />}
        {section === 'meetings' && <MeetingsView />}
        {section === 'coordination' && <CoordinationView />}
        {section === 'settings' && <TeamSettingsView />}
        </Suspense>
      </AppShell>
      <OpsSpotlightModal
        open={spotlightOpen}
        onClose={() => setSpotlightOpen(false)}
        onNavigate={setSection}
        onNavigateOpsDesk={handleNavigateOpsDesk}
        onQuickNewTask={handleQuickNewTask}
      />
    </>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ManagementWorkspace />
      <Toaster position="top-right" richColors />
    </AuthProvider>
  );
}

export default App;
