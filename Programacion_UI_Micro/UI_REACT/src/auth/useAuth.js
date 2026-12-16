import { useCallback, useEffect, useState } from 'react';
import { supabase, usernameToEmail, AUTH_LOCAL_DOMAIN } from '../supabaseClient';

/**
 * Errores de Supabase Auth → algo que un clínico entienda.
 * Los textos originales están en inglés y algunos son de bajo nivel (cuando
 * Supabase devuelve una página de error en vez de JSON sale "Unexpected
 * token '<'…", que no dice nada).
 */
export function mensajeAuth(err, fallback = 'No se pudo completar la operación.') {
  const m = String(err?.message || err || '');
  const code = String(err?.code || '');
  if (/unexpected token|not valid json|failed to fetch|networkerror|load failed|retryable/i.test(m)
      || err?.name === 'AuthRetryableFetchError') {
    return 'Supabase no está respondiendo (o no hay internet). Probá de nuevo en un minuto.';
  }
  if (/invalid login credentials/i.test(m)) return 'Usuario o contraseña incorrectos.';
  if (/email not confirmed/i.test(m)) return 'El mail de esta cuenta todavía no está confirmado.';
  if (/not authorized|email_address_not_authorized/i.test(m + code)) {
    return 'Ese mail todavía no puede recibir códigos: por ahora Supabase solo manda mails a los miembros del equipo del proyecto. Falta configurar el envío de mails (SMTP).';
  }
  const espera = m.match(/after (\d+) seconds?/i);
  if (espera) return `Esperá ${espera[1]} segundos antes de pedir otro código.`;
  if (/rate limit|over_email_send_rate_limit|too many/i.test(m + code)) {
    return 'Se mandaron demasiados mails en la última hora. Probá más tarde.';
  }
  if (/signups? not allowed|otp_disabled|user not found/i.test(m + code)) {
    return 'No hay ninguna cuenta con ese mail.';
  }
  if (/expired|invalid.*token|token.*invalid|otp_expired/i.test(m + code)) {
    return 'El código es incorrecto o ya venció. Pedí uno nuevo.';
  }
  if (/should be different|same_password/i.test(m + code)) {
    return 'La contraseña nueva tiene que ser distinta de la anterior.';
  }
  if (/weak_password|at least 6|password should be/i.test(m + code)) {
    return 'La contraseña tiene que tener al menos 6 caracteres.';
  }
  if (/already registered|user_already_exists/i.test(m + code)) return 'Ya existe una cuenta con ese usuario o mail.';
  return m || fallback;
}

/** Mail real para recibir códigos, o el motivo por el que no sirve. */
function mailParaCodigo(texto) {
  const email = usernameToEmail(texto);
  if (!email) return { error: 'Ingresá tu mail.' };
  if (email.endsWith(`@${AUTH_LOCAL_DOMAIN}`)) {
    return { error: 'Las cuentas con usuario no tienen un mail real donde recibir el código. Pedile a un administrador que te ponga una contraseña nueva.' };
  }
  return { email };
}

/**
 * Auth hook · expone session, profile (con role + is_approved) y acciones.
 *
 * Estados posibles:
 *   loading             — todavía estamos resolviendo la sesión
 *   anon                — sin sesión activa (mostrar LoginScreen)
 *   pending-approval    — sesión válida pero profile.is_approved === false
 *   ready               — sesión válida y aprobada (mostrar dashboard / admin)
 */
export default function useAuth() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);
  // Entró con el código de "me olvidé la contraseña": tiene sesión, pero
  // hasta elegir una contraseña nueva no pasa a la app.
  const [recovery, setRecovery] = useState(false);

  /** Trae el profile del usuario actual desde la tabla `profiles` */
  const fetchProfile = useCallback(async (userId) => {
    if (!userId) {
      setProfile(null);
      return null;
    }
    const CACHE_KEY = `chidori-profile-${userId}`;
    try {
      const { data, error: err } = await supabase
        .from('profiles')
        .select('id, role, is_approved, display_name, created_at')
        .eq('id', userId)
        .maybeSingle();
      if (err) throw err;
      setProfile(data);
      // Cache para modo offline (AP del Chidori sin internet): guardamos el
      // ultimo profile conocido para no bloquear con pending-approval sin red.
      if (data) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* noop */ } }
      return data;
    } catch (e) {
      console.error('[useAuth] fetchProfile', e);
      // Sin red (conectado al AP del Chidori): caer al ultimo profile cacheado
      // en vez de tirar al usuario a la pantalla de pendiente-de-aprobacion.
      try {
        const cached = localStorage.getItem(CACHE_KEY);
        if (cached) { const p = JSON.parse(cached); setProfile(p); return p; }
      } catch { /* noop */ }
      setProfile(null);
      return null;
    }
  }, []);

  /** Resolver inicial + suscripción a onAuthStateChange */
  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      const uid = data.session?.user?.id;
      if (uid) {
        // Offline-first: sembramos el profile cacheado AL INSTANTE para no
        // mostrar "pendiente de aprobacion" mientras la red responde (o sin
        // internet, como en el AP del Chidori). Luego fetchProfile lo refresca.
        try {
          const cached = localStorage.getItem(`chidori-profile-${uid}`);
          if (cached) setProfile(JSON.parse(cached));
        } catch { /* noop */ }
        fetchProfile(uid);
      }
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, sess) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setRecovery(false);
      setSession(sess);
      if (sess?.user?.id) fetchProfile(sess.user.id);
      else setProfile(null);
    });

    return () => {
      mounted = false;
      sub?.subscription?.unsubscribe();
    };
  }, [fetchProfile]);

  /** Login con usuario simple ("sa") o email completo. */
  const signIn = useCallback(async ({ username, password }) => {
    setError(null);
    const email = usernameToEmail(username);
    if (!email) {
      setError('Ingresá un usuario o email.');
      return false;
    }
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    if (err) {
      setError(mensajeAuth(err, 'No se pudo iniciar sesión.'));
      return false;
    }
    return true;
  }, []);

  /**
   * Código de 6 dígitos al mail · para entrar sin contraseña o para
   * recuperarla. Nunca crea cuentas: un mail sin cuenta da error.
   *   tipo 'login'    → signInWithOtp
   *   tipo 'recovery' → resetPasswordForEmail (la plantilla "Reset password"
   *                     de Supabase tiene que mandar {{ .Token }})
   */
  const pedirCodigo = useCallback(async (texto, tipo = 'login') => {
    setError(null);
    const { email, error: e } = mailParaCodigo(texto);
    if (e) { setError(e); return null; }
    const { error: err } = tipo === 'recovery'
      ? await supabase.auth.resetPasswordForEmail(email)
      : await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (err) { setError(mensajeAuth(err, 'No se pudo mandar el código.')); return null; }
    return email;
  }, []);

  const verificarCodigo = useCallback(async (email, codigo, tipo = 'login') => {
    setError(null);
    const token = String(codigo || '').replace(/\D/g, '');
    if (token.length < 6) { setError('El código tiene 6 dígitos.'); return false; }
    // La marca va ANTES de verificar: la sesión nueva no tiene que mostrar
    // la app ni un instante antes de elegir la contraseña.
    if (tipo === 'recovery') setRecovery(true);
    const { error: err } = await supabase.auth.verifyOtp({
      email, token, type: tipo === 'recovery' ? 'recovery' : 'email',
    });
    if (err) {
      if (tipo === 'recovery') setRecovery(false);
      setError(mensajeAuth(err, 'No se pudo verificar el código.'));
      return false;
    }
    return true;
  }, []);

  /** Contraseña nueva para el usuario con sesión (después del código de recuperación). */
  const cambiarContrasena = useCallback(async (password) => {
    setError(null);
    if ((password || '').length < 6) { setError('La contraseña tiene que tener al menos 6 caracteres.'); return false; }
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) { setError(mensajeAuth(err, 'No se pudo cambiar la contraseña.')); return false; }
    setRecovery(false);
    return true;
  }, []);

  /** Signup: crea cuenta + profile (queda en is_approved=false). */
  const signUp = useCallback(async ({ username, password, displayName }) => {
    setError(null);
    const email = usernameToEmail(username);
    if (!email) { setError('Elegí un nombre de usuario.'); return false; }
    if ((password || '').length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return false;
    }
    const { data, error: err } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName || username } },
    });
    if (err) {
      setError(mensajeAuth(err, 'No se pudo crear la cuenta.'));
      return false;
    }
    // El trigger SQL crea automáticamente la fila en `profiles` con is_approved=false
    return Boolean(data?.user);
  }, []);

  const signOut = useCallback(async () => {
    setError(null);
    await supabase.auth.signOut();
    setRecovery(false);
    setProfile(null);
    setSession(null);
  }, []);

  /** Permite a un componente forzar refresh del profile (post aprobación). */
  const refreshProfile = useCallback(() => {
    if (session?.user?.id) return fetchProfile(session.user.id);
    return Promise.resolve(null);
  }, [session, fetchProfile]);

  // Derivar el estado de alto nivel
  let status = 'loading';
  if (!loading) {
    if (!session) status = 'anon';
    else if (recovery) status = 'recovery';
    else if (!profile || profile.is_approved !== true) status = 'pending-approval';
    else status = 'ready';
  }

  const isAdmin = profile?.role === 'superadmin';

  return {
    status,
    session,
    profile,
    isAdmin,
    error,
    setError,
    signIn,
    signUp,
    signOut,
    refreshProfile,
    pedirCodigo,
    verificarCodigo,
    cambiarContrasena,
  };
}
