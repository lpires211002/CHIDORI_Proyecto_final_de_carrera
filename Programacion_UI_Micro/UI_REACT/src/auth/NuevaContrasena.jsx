import { useState } from 'react';
import { KeyRound, LogOut, AlertTriangle } from 'lucide-react';

/**
 * Después del código de "me olvidé la contraseña" el usuario ya tiene
 * sesión, pero no entra a la app hasta elegir una contraseña nueva.
 */
export default function NuevaContrasena({ email, onCambiar, onSignOut, error, setError }) {
  const [pass, setPass]   = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy]   = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (pass.length < 6) { setError('La contraseña tiene que tener al menos 6 caracteres.'); return; }
    if (pass !== pass2) { setError('Las dos contraseñas no coinciden.'); return; }
    setBusy(true);
    try { await onCambiar(pass); } finally { setBusy(false); }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card surface">
        <header className="auth-head">
          <div className="brand">
            <span className="brand-mark">Chidori</span>
          </div>
          <span className="section-label" style={{ display: 'block', marginTop: 6 }}>
            Elegí una contraseña nueva
          </span>
        </header>

        <form onSubmit={submit} className="stack-md">
          <p className="mute" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.5, margin: 0 }}>
            El código era correcto{email ? <> para <strong style={{ color: 'var(--type-hi)' }}>{email}</strong></> : null}.
            Elegí la contraseña con la que vas a entrar de ahora en más.
          </p>

          <div className="field">
            <label className="field-label" htmlFor="np-1">Contraseña nueva</label>
            <input id="np-1" className="input" type="password" autoComplete="new-password"
              value={pass} onChange={(e) => setPass(e.target.value)} minLength={6} required autoFocus />
            <span className="field-hint">Mínimo 6 caracteres.</span>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="np-2">Repetila</label>
            <input id="np-2" className="input" type="password" autoComplete="new-password"
              value={pass2} onChange={(e) => setPass2(e.target.value)} minLength={6} required />
          </div>

          {error && (
            <div className="auth-feedback err" role="alert">
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" className="button button-primary button-lg" disabled={busy}>
            <KeyRound size={16} /> {busy ? 'Guardando…' : 'Guardar y entrar'}
          </button>
          <button type="button" className="button button-ghost" onClick={onSignOut} disabled={busy}>
            <LogOut size={14} /> Cancelar y salir
          </button>
        </form>
      </div>
    </div>
  );
}
