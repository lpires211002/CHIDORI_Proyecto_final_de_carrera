import { useEffect, useState } from 'react';
import { LogIn, UserPlus, AlertTriangle, Mail, KeyRound, ArrowLeft } from 'lucide-react';

/**
 * LoginScreen · acepta usuario simple ("sa") o email completo.
 *
 * Pestañas: signin (login) y signup (alta). Dentro de "Iniciar sesión" hay
 * tres caminos:
 *   contraseña ............ el de siempre
 *   código por mail ....... mail → código de 6 dígitos → adentro
 *   me olvidé ............. mail → código → contraseña nueva (la pide App,
 *                           con la pantalla NuevaContrasena)
 * El código sirve solo para cuentas con mail real; las de usuario
 * (@chidori.local) no reciben mails y se resetean desde el panel admin.
 */

const ESPERA_REENVIO_S = 60;   // Supabase no deja pedir otro código antes

export default function LoginScreen({
  onSignIn, onSignUp, onPedirCodigo, onVerificarCodigo, error, setError,
}) {
  const [mode, setMode]           = useState('signin'); // signin | signup
  // signin: password | codigo | olvido · cada uno con su paso
  const [via, setVia]             = useState('password');
  const [paso, setPaso]           = useState('mail');   // mail | codigo (solo via codigo/olvido)
  const [username, setUsername]   = useState('');
  const [displayName, setDisplay] = useState('');
  const [password, setPassword]   = useState('');
  const [codigo, setCodigo]       = useState('');
  const [emailEnviado, setEmailEnviado] = useState(null);
  const [busy, setBusy]           = useState(false);
  const [info, setInfo]           = useState(null);
  const [espera, setEspera]       = useState(0);

  // Cuenta regresiva para "Reenviar código"
  useEffect(() => {
    if (espera <= 0) return undefined;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const irA = (nuevaVia) => {
    setVia(nuevaVia);
    setPaso('mail');
    setCodigo('');
    setEmailEnviado(null);
    setError(null);
    setInfo(null);
  };

  const tipoCodigo = via === 'olvido' ? 'recovery' : 'login';

  const pedir = async () => {
    const email = await onPedirCodigo(username, tipoCodigo);
    if (!email) return;
    setEmailEnviado(email);
    setPaso('codigo');
    setCodigo('');
    setEspera(ESPERA_REENVIO_S);
    setInfo(`Te mandamos un código a ${email}. Puede tardar un minuto; revisá también el spam.`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      if (mode === 'signup') {
        setInfo(null);
        const ok = await onSignUp({ username, password, displayName });
        if (!ok) return;
        setInfo('Cuenta creada. Esperá la aprobación del administrador para poder ingresar.');
        setMode('signin');
        return;
      }
      if (via === 'password') {
        setInfo(null);
        await onSignIn({ username, password });
        return;
      }
      if (paso === 'mail') {
        await pedir();
        return;
      }
      // paso 'codigo': si es de recuperación, App muestra la pantalla de
      // contraseña nueva en cuanto se verifica
      await onVerificarCodigo(emailEnviado, codigo, tipoCodigo);
    } finally {
      setBusy(false);
    }
  };

  const reenviar = async () => {
    if (busy || espera > 0) return;
    setBusy(true);
    setError(null);
    try { await pedir(); } finally { setBusy(false); }
  };

  const titulo = mode === 'signup' ? null
    : via === 'codigo' ? 'Entrar con un código por mail'
      : via === 'olvido' ? 'Recuperar la contraseña'
        : null;

  return (
    <div className="auth-shell">
      <div className="auth-card surface">
        <header className="auth-head">
          <div className="brand">
            <span className="brand-mark">Chidori</span>
          </div>
          <span className="section-label" style={{ display: 'block', marginTop: 6 }}>
            Instrumento de bioimpedancia vesical
          </span>
        </header>

        <div className="segment" style={{ marginBottom: 22 }}>
          <button
            type="button"
            className={`segment-item ${mode === 'signin' ? 'active' : ''}`}
            onClick={() => { setMode('signin'); irA('password'); }}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            className={`segment-item ${mode === 'signup' ? 'active' : ''}`}
            onClick={() => { setMode('signup'); irA('password'); }}
          >
            Crear cuenta
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack-md">
          {titulo && (
            <div className="row" style={{ gap: 8, marginTop: -6 }}>
              <button type="button" className="icon-button" onClick={() => irA('password')} aria-label="Volver a usuario y contraseña" title="Volver">
                <ArrowLeft size={15} />
              </button>
              <span style={{ color: 'var(--type-hi)', fontWeight: 500 }}>{titulo}</span>
            </div>
          )}

          {(via === 'password' || paso === 'mail' || mode === 'signup') && (
            <div className="field">
              <label className="field-label" htmlFor="auth-user">
                {mode === 'signin' && via !== 'password' ? 'Tu mail' : 'Usuario o email'}
              </label>
              <input
                id="auth-user"
                className="input"
                type={mode === 'signin' && via !== 'password' ? 'email' : 'text'}
                autoComplete={mode === 'signin' && via !== 'password' ? 'email' : 'username'}
                autoCapitalize="none"
                autoCorrect="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={mode === 'signin' && via !== 'password' ? 'usuario@dominio.com' : 'sa, juan, o usuario@dominio.com'}
                required
                autoFocus
              />
              <span className="field-hint">
                {mode === 'signin' && via !== 'password'
                  ? 'El mail con el que entrás a Chidori. Te llega un código de 6 dígitos.'
                  : <>Si no incluís dominio, se asume <code>@chidori.local</code>.</>}
              </span>
            </div>
          )}

          {mode === 'signup' && (
            <div className="field">
              <label className="field-label" htmlFor="auth-display">Nombre visible</label>
              <input
                id="auth-display"
                className="input"
                type="text"
                value={displayName}
                onChange={(e) => setDisplay(e.target.value)}
                placeholder="Nombre del clínico"
              />
              <span className="field-hint">
                Se mostrará en la lista de sesiones del administrador.
              </span>
            </div>
          )}

          {(mode === 'signup' || via === 'password') && (
            <div className="field">
              <label className="field-label" htmlFor="auth-pass">Contraseña</label>
              <input
                id="auth-pass"
                className="input"
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={mode === 'signup' ? 6 : 1}
              />
              {mode === 'signup' && (
                <span className="field-hint">Mínimo 6 caracteres.</span>
              )}
            </div>
          )}

          {mode === 'signin' && via !== 'password' && paso === 'codigo' && (
            <div className="field">
              <label className="field-label" htmlFor="auth-code">Código</label>
              <input
                id="auth-code"
                className="input numeric code-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={10}
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                required
                autoFocus
              />
              <span className="field-hint">
                Mandado a <strong>{emailEnviado}</strong>.{' '}
                <button type="button" className="link-button" onClick={reenviar} disabled={busy || espera > 0}>
                  {espera > 0 ? `Reenviar en ${espera} s` : 'Reenviar código'}
                </button>
                {' · '}
                <button type="button" className="link-button" onClick={() => { setPaso('mail'); setInfo(null); setError(null); }}>
                  Cambiar mail
                </button>
              </span>
            </div>
          )}

          {error && (
            <div className="auth-feedback err" role="alert">
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          )}
          {info && (
            <div className="auth-feedback ok" role="status">
              <span>{info}</span>
            </div>
          )}

          <button type="submit" className="button button-primary button-lg" disabled={busy}>
            {mode === 'signup'
              ? <><UserPlus size={16} /> Crear cuenta</>
              : via === 'password'
                ? <><LogIn size={16} /> Ingresar</>
                : paso === 'mail'
                  ? <><Mail size={16} /> {busy ? 'Mandando…' : 'Mandarme el código'}</>
                  : via === 'olvido'
                    ? <><KeyRound size={16} /> {busy ? 'Verificando…' : 'Verificar y elegir contraseña'}</>
                    : <><LogIn size={16} /> {busy ? 'Verificando…' : 'Ingresar'}</>}
          </button>

          {mode === 'signin' && via === 'password' && (
            <div className="row auth-alt" style={{ justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="link-button" onClick={() => irA('codigo')}>
                Entrar con un código por mail
              </button>
              <span className="mute">·</span>
              <button type="button" className="link-button" onClick={() => irA('olvido')}>
                Me olvidé la contraseña
              </button>
            </div>
          )}

          <p className="mute" style={{ fontSize: 'var(--t-xs)', textAlign: 'center', marginTop: 8 }}>
            {mode === 'signin'
              ? 'Las cuentas nuevas requieren aprobación del administrador antes de poder ingresar.'
              : 'Tu cuenta quedará pendiente de aprobación hasta que el administrador la habilite.'}
          </p>
        </form>
      </div>

      <p className="mute" style={{
        position: 'fixed', bottom: 18, left: 0, right: 0, textAlign: 'center',
        fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)',
      }}>
        Chidori · Instrumento clínico · Proyecto Final de Carrera 2026
      </p>
    </div>
  );
}
