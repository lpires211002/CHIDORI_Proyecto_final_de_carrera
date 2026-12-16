import React, { useState } from 'react';
import useAuth             from './auth/useAuth';
import AuthSplash          from './auth/AuthSplash';
import LoginScreen         from './auth/LoginScreen';
import PendingApproval     from './auth/PendingApproval';
import NuevaContrasena     from './auth/NuevaContrasena';
import AdminView           from './admin/AdminView';
import Dashboard           from './Dashboard';
import { withViewTransition } from './lib/viewTransition';

/**
 * App · auth gate + admin mode router.
 *
 * Estados:
 *   loading            → AuthSplash
 *   anon               → LoginScreen
 *   recovery           → NuevaContrasena (entró con el código de "me olvidé")
 *   pending-approval   → PendingApproval
 *   ready + clinician  → Dashboard
 *   ready + admin      → Dashboard | AdminView (toggle persistente)
 *
 * El admin tiene acceso completo a ambas vistas. El modo se recuerda en
 * localStorage para que la próxima vez que entre arranque donde dejó.
 */
export default function App() {
  const {
    status, session, profile, isAdmin, error, setError,
    signIn, signUp, signOut, refreshProfile,
    pedirCodigo, verificarCodigo, cambiarContrasena,
  } = useAuth();

  // Modo activo del admin: 'panel' (AdminView) | 'dashboard' (medición)
  const [adminMode, setAdminMode] = useState(
    () => localStorage.getItem('chidori-admin-mode') || 'panel'
  );

  const switchAdminMode = (mode) => {
    // View Transitions API: crossfade entre AdminView y Dashboard
    withViewTransition(() => {
      setAdminMode(mode);
      localStorage.setItem('chidori-admin-mode', mode);
    });
  };

  // Wrap onSignOut para que también dispare crossfade hacia LoginScreen
  const wrappedSignOut = () => withViewTransition(() => signOut());

  if (status === 'loading') return <AuthSplash />;

  if (status === 'anon') {
    return (
      <LoginScreen
        onSignIn={signIn}
        onSignUp={signUp}
        onPedirCodigo={pedirCodigo}
        onVerificarCodigo={verificarCodigo}
        error={error}
        setError={setError}
      />
    );
  }

  // Entró con el código de recuperación: primero la contraseña nueva
  if (status === 'recovery') {
    return (
      <NuevaContrasena
        email={session?.user?.email}
        onCambiar={cambiarContrasena}
        onSignOut={signOut}
        error={error}
        setError={setError}
      />
    );
  }

  if (status === 'pending-approval') {
    return (
      <PendingApproval
        session={session}
        onSignOut={signOut}
        onRefresh={refreshProfile}
      />
    );
  }

  // Admin: ambas vistas disponibles, el toggle decide cuál mostrar
  if (isAdmin) {
    if (adminMode === 'panel') {
      return (
        <AdminView
          profile={profile}
          onSignOut={wrappedSignOut}
          onSwitchToDashboard={() => switchAdminMode('dashboard')}
        />
      );
    }
    return (
      <Dashboard
        session={session}
        profile={profile}
        onSignOut={wrappedSignOut}
        isAdmin
        onSwitchToAdmin={() => switchAdminMode('panel')}
      />
    );
  }

  // Clínico: solo dashboard
  return <Dashboard session={session} profile={profile} onSignOut={wrappedSignOut} />;
}
