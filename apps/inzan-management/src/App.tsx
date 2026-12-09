import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { AuthScreen } from './components/AuthScreen';
import { AppShell } from './components/AppShell';
import { OpsSpotlightModal, type OpsDeskTab } from './components/OpsSpotlightModal';
import { AuthProvider, type NavSection, useAuth } from './context/AuthContext';
import { ApprovalsView } from './views/ApprovalsView';
import { CoordinationView } from './views/CoordinationView';
import { DocumentationView } from './views/DocumentationView';
import { ExecutiveDashboard } from './views/ExecutiveDashboard';
import { LoyaltyProgramView } from './views/LoyaltyProgramView';
import { MeetingsView } from './views/MeetingsView';
import { MilestonesView } from './views/MilestonesView';
import { OpsDeskView } from './views/OpsDeskView';
import { TasksMatrixView } from './views/TasksMatrixView';
import { TeamSettingsView } from './views/TeamSettingsView';

function ManagementWorkspace() {
  const { loading, user } = useAuth();
  const [section, setSection] = useState<NavSection>('dashboard');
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
        {section === 'approvals' && <ApprovalsView />}
        {section === 'docs' && <DocumentationView />}
        {section === 'loyalty' && <LoyaltyProgramView />}
        {section === 'tasks' && <TasksMatrixView externalCreateTrigger={quickTaskTrigger} />}
        {section === 'milestones' && <MilestonesView />}
        {section === 'meetings' && <MeetingsView />}
        {section === 'coordination' && <CoordinationView />}
        {section === 'settings' && <TeamSettingsView />}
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
