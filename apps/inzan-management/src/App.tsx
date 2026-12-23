import { Toaster } from 'sonner';
import { AuthScreen } from './components/AuthScreen';
import { AuthProvider, useAuth } from './context/AuthContext';
import { InzanManagementPrototypeApp } from './ops/InzanManagementPrototypeApp';

function ManagementWorkspace() {
  const { loading, user } = useAuth();

  if (loading) {
    return (
      <div className="ops-auth-shell">
        <div style={{ textAlign: 'center' }}>
          <p className="kicker" style={{ fontFamily: 'Michroma, sans-serif', letterSpacing: '0.16em', fontSize: 11 }}>
            INZAN ATHLETICS
          </p>
          <p className="fine" style={{ margin: 0 }}>Loading Management OS…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return <InzanManagementPrototypeApp />;
}

export function App() {
  return (
    <AuthProvider>
      <ManagementWorkspace />
      <Toaster position="top-right" theme="dark" />
    </AuthProvider>
  );
}

export default App;
