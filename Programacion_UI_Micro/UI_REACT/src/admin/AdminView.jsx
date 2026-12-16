import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, LayoutGroup } from 'framer-motion';
import {
  Shield, ShieldOff, LogOut, X, UserCheck, UserX, RefreshCw, Search, ChevronRight,
  Activity, Pencil, Trash2, Download, FileText, Table, FileType2, Save, Menu,
  ChevronDown, PenLine, Eye, EyeOff, KeyRound,
} from 'lucide-react';
import { supabase, emailToUsername } from '../supabaseClient';
import ConfirmModal from '../components/ConfirmModal';
import ShimmerSkeleton from '../components/ShimmerSkeleton';
import MobileMenu, { MobileMenuItem, MobileMenuSection } from '../components/MobileMenu';
import { exportPDF, exportCSV, exportTXT } from '../lib/exporters';
import FieldsPanel from './FieldsPanel';
import SessionChart from './SessionChart';
import CurveEditor from './CurveEditor';
import DynamicFields from '../components/DynamicFields';
import { fetchFields, coerceValues, updatePatient, patientLabel } from '../lib/patients';
import { renderChartPNG } from '../lib/chartImage';
import { mensajeAuth } from '../auth/useAuth';
import {
  cargarEdicion, cargarRevision, cargarComentarios, guardarRevision, eventosDeEdicion,
  resumenesDeSesiones, AVISO_SQL,
} from '../lib/edicionDB';
import {
  tasaSerie, describirEdicion, comentariosEnSerie, periodoMuestreo, fmtTiempo,
} from '../lib/edicion';

const sessionLayoutId = (id) => `session-card-${id}`;

/* Roles · el frontend solo distingue 'superadmin' (panel completo) del resto.
 * Al quitar admin se vuelve a 'clinician' (rol por defecto del trigger de signup). */
const ROLE_ADMIN     = 'superadmin';
const ROLE_CLINICIAN = 'clinician';

/**
 * AdminView · vista del superadmin.
 *
 *   tab "sessions"  → catálogo global de sesiones · drill-down con edit/delete/download
 *   tab "accounts"  → aprobaciones de cuentas pendientes
 */
/* Calibracion que va en el PDF de una sesion guardada.
 * Es la de la escala en la que ESTAN los ohms (calibration_shown), no la que
 * uso el firmware: desde la rev 4 pueden no coincidir, cuando se modifico la
 * placa y no se reflasheo (P-004 s9: R9 ya en 1,1k, firmware en 2,2k). */
function calibracionDelReporte(s) {
  const c = s.cal_shown;
  if (c) {
    const k   = Number(c.k_cal);
    const kfw = s.k_cal_firmware != null ? Number(s.k_cal_firmware) : null;
    return {
      kcal: k,
      vdet: Number(c.v_detector),
      label: c.label,
      matched: s.calibration_matched,
      kcalFirmware: kfw != null && Math.abs(kfw - k) > 0.001 * k ? kfw : null,
      reescalada: kfw == null && s.calibration_id != null && s.calibration_id !== s.calibration_shown,
    };
  }
  return s.k_cal_firmware != null
    ? { kcal: s.k_cal_firmware, vdet: s.v_detector_firmware, matched: s.calibration_matched }
    : null;
}

export default function AdminView({ profile, onSignOut, onSwitchToDashboard }) {
  const [tab, setTab] = useState('sessions');
  const [accounts, setAccounts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [selectedSession, setSelectedSession] = useState(null);
  const [filter, setFilter] = useState('');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // Cambio de rol pendiente de confirmación: { account, nextRole } | null
  const [roleChange, setRoleChange] = useState(null);
  // Cuenta a la que se le pone contraseña nueva | null
  const [passAccount, setPassAccount] = useState(null);

  const loadAccounts = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const { data, error: err } = await supabase
        .from('profiles')
        .select('id, role, is_approved, display_name, created_at, email')
        .order('created_at', { ascending: false });
      if (err) throw err;
      setAccounts(data || []);
    } catch (e) {
      setError(e.message || 'No se pudieron leer las cuentas.');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      // Las columnas de calibracion llegaron con la 1.8.0. Si la base todavia
      // no corrio sql/calibracion.sql, se reintenta sin ellas: es preferible
      // un panel sin ese dato a un panel que no abre.
      const COLS_BASE = `
          id, created_at, patient_name, patient_age, patient_gender,
          patient_weight, patient_height, patient_iliac_circ, menstruation_info,
          initial_impedance, final_impedance, elapsed_time_str, total_events,
          user_id, patient_id, session_number, session_data, notes,
          patient:patients ( id, code, first_name, last_name, data, notes )`;
      const COLS_CAL = `, k_cal_firmware, v_detector_firmware, calibration_matched, calibration_id, calibration_shown`;

      let { data: sessRows, error: err1 } = await supabase
        .from('sessions')
        .select(COLS_BASE + COLS_CAL)
        .order('created_at', { ascending: false })
        .limit(200);
      if (err1 && /(k_cal_firmware|calibration_)/i.test(err1.message || '')) {
        ({ data: sessRows, error: err1 } = await supabase
          .from('sessions')
          .select(COLS_BASE)
          .order('created_at', { ascending: false })
          .limit(200));
      }
      if (err1) throw err1;

      const ownerIds = [...new Set((sessRows || []).map((s) => s.user_id).filter(Boolean))];
      let ownersById = new Map();
      if (ownerIds.length > 0) {
        const { data: profRows, error: err2 } = await supabase
          .from('profiles')
          .select('id, display_name, email')
          .in('id', ownerIds);
        if (err2) throw err2;
        ownersById = new Map((profRows || []).map((p) => [p.id, p]));
      }

      // Catalogo de calibraciones: el PDF tiene que decir la constante de la
      // escala en la que ESTAN los ohms, no la que uso el firmware. Si la
      // tabla no existe o no se puede leer, el PDF cae al dato del firmware.
      let calById = new Map();
      {
        const { data: calRows, error: errCal } = await supabase
          .from('calibrations').select('id, label, k_cal, v_detector');
        if (!errCal) calById = new Map((calRows || []).map((c) => [c.id, c]));
      }

      // Ediciones y apta / no apta (sql/edicion_sesiones.sql). Si la base no
      // las tiene todavía, el listado sale igual, sin esas marcas.
      let resumenes = { ediciones: new Map(), revisiones: new Map() };
      try {
        resumenes = await resumenesDeSesiones(supabase, (sessRows || []).map((s) => s.id));
      } catch { /* sin marcas de edición */ }

      const merged = (sessRows || []).map((s) => ({
        ...s,
        owner: s.user_id ? ownersById.get(s.user_id) || null : null,
        cal_shown: s.calibration_shown != null ? calById.get(s.calibration_shown) || null : null,
        edicion_resumen: resumenes.ediciones.get(s.id) || null,
        revision: resumenes.revisiones.get(s.id) || null,
      }));
      setSessions(merged);
    } catch (e) {
      setError(e.message || 'No se pudieron leer las sesiones.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'accounts') loadAccounts();
    else loadSessions();
  }, [tab, loadAccounts, loadSessions]);

  const setApproval = async (id, value) => {
    try {
      const { error: err } = await supabase
        .from('profiles')
        .update({ is_approved: value })
        .eq('id', id);
      if (err) throw err;
      setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, is_approved: value } : a)));
    } catch (e) {
      setError(e.message || 'No se pudo actualizar la cuenta.');
    }
  };

  /**
   * setRole · promueve o degrada una cuenta.
   * Guardas:
   *   - Un admin no puede quitarse su propio rol (evita lock-out accidental;
   *     siempre queda al menos quien está operando el panel).
   *   - El cambio pasa por un ConfirmModal con hold (ver roleChange).
   */
  const setRole = async (id, role) => {
    if (id === profile?.id && role !== ROLE_ADMIN) {
      setError('No podés quitarte tu propio rol de administrador.');
      return;
    }
    try {
      const { data, error: err } = await supabase
        .from('profiles')
        .update({ role })
        .eq('id', id)
        .select('id, role');
      if (err) throw err;
      // RLS puede "aceptar" el update sin tocar filas (0 rows): verificamos.
      if (!data || data.length === 0 || data[0].role !== role) {
        throw new Error(
          'La base de datos rechazó el cambio de rol (política RLS). ' +
          'Revisá que la policy de UPDATE sobre profiles permita modificar role a los admins.'
        );
      }
      setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, role } : a)));
    } catch (e) {
      setError(e.message || 'No se pudo cambiar el rol.');
    }
  };

  /** Re-fetch una sesión y actualizar la lista (post-edit). */
  const refreshSession = async (sessionId) => {
    const { data, error: err } = await supabase
      .from('sessions')
      .select('id, created_at, patient_name, patient_age, patient_gender, patient_weight, patient_height, patient_iliac_circ, menstruation_info, initial_impedance, final_impedance, elapsed_time_str, total_events, user_id, patient_id, session_number, session_data, notes, patient:patients ( id, code, first_name, last_name, data, notes )')
      .eq('id', sessionId)
      .maybeSingle();
    if (err || !data) return;
    let extra = {};
    try {
      const r = await resumenesDeSesiones(supabase, [sessionId]);
      extra = { edicion_resumen: r.ediciones.get(sessionId) || null, revision: r.revisiones.get(sessionId) || null };
    } catch { /* se queda con las marcas anteriores */ }
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, ...data, ...extra } : s)));
    setSelectedSession((cur) => (cur && cur.id === sessionId ? { ...cur, ...data, ...extra } : cur));
  };

  /** Borrar la sesión (cascade: measurements + events). */
  const deleteSession = async (sessionId) => {
    const { error: err } = await supabase.from('sessions').delete().eq('id', sessionId);
    if (err) {
      setError(err.message || 'No se pudo eliminar la sesión.');
      return false;
    }
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    setSelectedSession(null);
    return true;
  };

  const filteredSessions = useMemo(() => {
    if (!filter.trim()) return sessions;
    const f = filter.toLowerCase();
    return sessions.filter((s) =>
      [s.patient?.code, s.patient?.last_name, s.patient?.first_name,
       s.patient_name, s.owner?.display_name, s.owner?.email, s.elapsed_time_str]
        .filter(Boolean).some((x) => x.toLowerCase().includes(f))
    );
  }, [sessions, filter]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">Chidori</span>
          <span className="brand-tag" style={{ color: 'var(--signal)' }}>
            <Shield size={11} style={{ verticalAlign: '-1px', marginRight: 6 }} />
            Panel de administración
          </span>
        </div>

        <div className="app-actions">
          <button
            type="button"
            className="button button-sm"
            onClick={onSwitchToDashboard}
            title="Cambiar a la vista de medición"
          >
            <Activity size={14} />
            Tomar mediciones
          </button>
          <span className="pill pill-confirm keep-mobile">
            <span className="pill-dot" />
            {profile?.display_name || 'sa'}
          </span>
          <button type="button" className="icon-button" onClick={onSignOut} title="Cerrar sesión">
            <LogOut size={15} />
          </button>

          {/* Hamburguesa · solo visible en mobile */}
          <button
            type="button"
            className="mobile-toggle"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Abrir menú"
          >
            <Menu size={18} />
          </button>
        </div>
      </header>

      <MobileMenu
        open={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        header={
          <div>
            <span className="brand-mark">Chidori</span>
            <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--signal)', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
              Administrador
            </div>
          </div>
        }
      >
        <MobileMenuSection>Vista</MobileMenuSection>
        <MobileMenuItem
          icon={Activity}
          label="Tomar mediciones"
          hint="Cambiar a la vista de medición"
          onClick={() => { setIsMobileMenuOpen(false); onSwitchToDashboard(); }}
        />

        <MobileMenuSection>Cuenta</MobileMenuSection>
        <MobileMenuItem
          icon={LogOut}
          label="Cerrar sesión"
          danger
          onClick={() => { setIsMobileMenuOpen(false); onSignOut(); }}
        />
      </MobileMenu>

      <main className="app-main">
        <div className="segment">
          <button
            type="button"
            className={`segment-item ${tab === 'sessions' ? 'active' : ''}`}
            onClick={() => setTab('sessions')}
          >
            Sesiones registradas
          </button>
          <button
            type="button"
            className={`segment-item ${tab === 'accounts' ? 'active' : ''}`}
            onClick={() => setTab('accounts')}
          >
            Cuentas de clínicos
          </button>
          <button
            type="button"
            className={`segment-item ${tab === 'fields' ? 'active' : ''}`}
            onClick={() => setTab('fields')}
          >
            Campos que se miden
          </button>
        </div>

        {error && (
          <div className="auth-feedback err" role="alert" style={{ alignSelf: 'stretch' }}>
            {error}
          </div>
        )}

        {tab === 'sessions' && (
          // LayoutGroup aísla los layoutIds del morphing dialog para que no
          // crucen con otros motion components de la página.
          <LayoutGroup id="admin-sessions">

          <SessionsPanel
            sessions={filteredSessions}
            busy={busy}
            filter={filter}
            setFilter={setFilter}
            onReload={loadSessions}
            setSelectedSession={setSelectedSession}
            morphingId={selectedSession?.id || null}
          />

          <AnimatePresence>
            {selectedSession && (
              <SessionDetailModal
                key={selectedSession.id}
                session={selectedSession}
                onClose={() => setSelectedSession(null)}
                onSessionUpdated={refreshSession}
                onSessionDeleted={deleteSession}
              />
            )}
          </AnimatePresence>
          </LayoutGroup>
        )}

        {tab === 'fields' && (
          <FieldsPanel supabase={supabase} onAlert={(m, t) => setError(t === 'success' ? null : m)} />
        )}

        {tab === 'accounts' && (
          <AccountsPanel
            accounts={accounts}
            busy={busy}
            selfId={profile?.id}
            onReload={loadAccounts}
            onApprove={(id) => setApproval(id, true)}
            onRevoke={(id) => setApproval(id, false)}
            onRequestRoleChange={(account, nextRole) => setRoleChange({ account, nextRole })}
            onSetPassword={(account) => setPassAccount(account)}
          />
        )}
      </main>

      {passAccount && (
        <ContrasenaModal
          account={passAccount}
          onClose={() => setPassAccount(null)}
        />
      )}

      <ConfirmModal
        open={Boolean(roleChange)}
        title={roleChange?.nextRole === ROLE_ADMIN ? 'Dar acceso de administrador' : 'Quitar acceso de administrador'}
        body={roleChange && (
          <>
            <p style={{ marginBottom: 10 }}>
              {roleChange.nextRole === ROLE_ADMIN ? (
                <>
                  <strong>{roleChange.account.display_name || emailToUsername(roleChange.account.email)}</strong>{' '}
                  pasará a ser administrador: tendrá acceso global a todas las sesiones,
                  podrá aprobar cuentas y otorgar o quitar este mismo rol.
                </>
              ) : (
                <>
                  <strong>{roleChange.account.display_name || emailToUsername(roleChange.account.email)}</strong>{' '}
                  dejará de ser administrador y volverá a operar como clínico
                  (solo sus propias sesiones).
                </>
              )}
            </p>
            <p>Mantenga presionado el botón para confirmar.</p>
          </>
        )}
        actionLabel={roleChange?.nextRole === ROLE_ADMIN ? 'Mantener para promover' : 'Mantener para quitar'}
        onCancel={() => setRoleChange(null)}
        onConfirm={async () => {
          const rc = roleChange;
          setRoleChange(null);
          if (rc) await setRole(rc.account.id, rc.nextRole);
        }}
        holdMs={1200}
      />

      <footer className="app-footer">
        <span>Modo administrador · acceso global a sesiones y cuentas</span>
        <span>Chidori 2026</span>
      </footer>

    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

function AccountsPanel({ accounts, busy, selfId, onReload, onApprove, onRevoke, onRequestRoleChange, onSetPassword }) {
  const pending  = accounts.filter((a) => !a.is_approved);
  const approved = accounts.filter((a) => a.is_approved);
  const admins   = accounts.filter((a) => a.role === ROLE_ADMIN);

  return (
    <section className="stack-md">
      <div className="row-between">
        <div>
          <h2>Cuentas</h2>
          <span className="section-label" style={{ display: 'block', marginTop: 4 }}>
            {pending.length} pendientes · {approved.length} aprobadas · {admins.length} admin{admins.length === 1 ? '' : 's'}
          </span>
        </div>
        <button type="button" className="button button-ghost button-sm" onClick={onReload} disabled={busy}>
          <RefreshCw size={13} className={busy ? 'rotating' : ''} />
          Recargar
        </button>
      </div>

      <div className="surface" style={{ overflow: 'hidden' }}>
        {busy && accounts.length === 0 && (
          <div style={{ padding: '14px 18px' }}>
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '12px 0', borderBottom: '1px solid var(--hairline)' }}>
                <div style={{ flex: 1 }}>
                  <ShimmerSkeleton width="40%" height={14} />
                  <div style={{ height: 6 }} />
                  <ShimmerSkeleton width="55%" height={11} />
                </div>
                <ShimmerSkeleton width={70} height={22} style={{ borderRadius: 999 }} />
                <ShimmerSkeleton width={86} height={28} />
              </div>
            ))}
          </div>
        )}
        {!busy && accounts.length === 0 && (
          <div style={{ padding: '32px 20px', textAlign: 'center', color: 'var(--type-mute)', fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)' }}>
            Sin cuentas todavía.
          </div>
        )}
        {accounts.map((a) => {
          const username = emailToUsername(a.email);
          const isAdminAcc = a.role === ROLE_ADMIN;
          const isSelf     = a.id === selfId;
          return (
            <div
              key={a.id}
              className="admin-row"
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto auto auto auto',
                alignItems: 'center',
                gap: 14,
                padding: '14px 18px',
                borderBottom: '1px solid var(--hairline)',
              }}
            >
              <div>
                <div style={{ color: 'var(--type-hi)', fontWeight: 500 }}>
                  {a.display_name || username}
                  {isSelf && (
                    <span className="mute" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)', marginLeft: 8 }}>
                      (vos)
                    </span>
                  )}
                </div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)', color: 'var(--type-mute)' }}>
                  {username}
                </div>
              </div>
              <span className="mute" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)' }}>
                {new Date(a.created_at).toLocaleDateString('es-AR')}
              </span>

              {/* Rol */}
              {isAdminAcc ? (
                <span className="pill pill-syncing" title="Acceso global: sesiones, cuentas y roles">
                  <Shield size={11} />
                  Admin
                </span>
              ) : (
                <span className="pill pill-off">
                  <span className="pill-dot" />
                  Clínico
                </span>
              )}

              {/* Aprobación */}
              {a.is_approved
                ? <span className="pill pill-confirm"><span className="pill-dot" />Aprobada</span>
                : <span className="pill pill-alarm"><span className="pill-dot" />Pendiente</span>}

              {/* Acciones */}
              <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="button button-ghost button-sm"
                  title="Ponerle una contraseña nueva a esta cuenta"
                  onClick={() => onSetPassword(a)}
                >
                  <KeyRound size={13} />
                  Contraseña
                </button>
                {/* Promover / quitar admin · solo cuentas aprobadas, nunca sobre uno mismo */}
                {a.is_approved && !isSelf && (
                  isAdminAcc ? (
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      title="Quitar el rol de administrador"
                      onClick={() => onRequestRoleChange(a, ROLE_CLINICIAN)}
                    >
                      <ShieldOff size={13} />
                      Quitar admin
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      title="Dar acceso de administrador"
                      onClick={() => onRequestRoleChange(a, ROLE_ADMIN)}
                    >
                      <Shield size={13} />
                      Hacer admin
                    </button>
                  )
                )}

                {/* Aprobación de la cuenta */}
                {isSelf ? (
                  <span className="mute" style={{ fontSize: 'var(--t-xs)' }}>—</span>
                ) : a.is_approved ? (
                  <button type="button" className="button button-ghost button-sm" onClick={() => onRevoke(a.id)}>
                    <UserX size={13} />
                    Revocar
                  </button>
                ) : (
                  <button type="button" className="button button-primary button-sm" onClick={() => onApprove(a.id)}>
                    <UserCheck size={13} />
                    Aprobar
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * El admin le pone una contraseña nueva a una cuenta (sql/cuentas_contrasenas.sql).
 * Sirve sobre todo para las cuentas de usuario (@chidori.local), que no
 * tienen mail donde recibir el código de recuperación.
 */
function ContrasenaModal({ account, onClose }) {
  const [pass, setPass] = useState('');
  const [ver, setVer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [listo, setListo] = useState(false);
  const nombre = account.display_name || emailToUsername(account.email);

  const generar = () => {
    // Sin caracteres que se confunden al dictarla (0/O, 1/l/I)
    const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const r = new Uint32Array(10);
    globalThis.crypto.getRandomValues(r);
    setPass(Array.from(r, (x) => abc[x % abc.length]).join(''));
    setVer(true);
  };

  const guardar = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (pass.length < 6) { setError('Mínimo 6 caracteres.'); return; }
    setBusy(true);
    try {
      const { error: err } = await supabase.rpc('admin_set_password', { p_user: account.id, p_password: pass });
      if (err) {
        const falta = /admin_set_password|could not find the function|PGRST202/i.test(`${err.message} ${err.code}`);
        throw new Error(falta
          ? 'Falta correr sql/cuentas_contrasenas.sql en Supabase.'
          : err.message);
      }
      setListo(true);
    } catch (e2) {
      setError(e2.message || 'No se pudo cambiar la contraseña.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-veil" onClick={busy ? undefined : onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
        <div className="modal-head">
          <h3>Contraseña nueva · {nombre}</h3>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar" disabled={busy}>
            <X size={16} />
          </button>
        </div>
        <form className="modal-body stack-md" onSubmit={guardar}>
          {listo ? (
            <>
              <div className="auth-feedback ok" role="status">
                Listo. {nombre} ya puede entrar con la contraseña nueva.
              </div>
              <span className="field-hint">
                Pasásela por un canal privado. Puede cambiarla después con “Me olvidé la contraseña”
                si su cuenta tiene un mail real.
              </span>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="button button-primary" onClick={onClose}>Cerrar</button>
              </div>
            </>
          ) : (
            <>
              <span className="field-hint">
                Cuenta: <code>{account.email}</code>. La contraseña actual deja de valer; si ya tiene
                la app abierta en alguna compu, sigue adentro hasta que cierre sesión.
              </span>
              <div className="field">
                <label className="field-label" htmlFor="adm-pass">Contraseña nueva</label>
                <div className="pass-row">
                  <input
                    id="adm-pass"
                    className="input"
                    type={ver ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    minLength={6}
                    required
                    autoFocus
                  />
                  <button type="button" className="icon-button" onClick={() => setVer((v) => !v)}
                    title={ver ? 'Ocultar' : 'Mostrar'} aria-label={ver ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
                    {ver ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <span className="field-hint">
                  Mínimo 6 caracteres.{' '}
                  <button type="button" className="link-button" onClick={generar}>Generar una</button>
                </span>
              </div>
              {error && <div className="auth-feedback err" role="alert">{error}</div>}
              <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="button button-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
                <button type="submit" className="button button-primary" disabled={busy}>
                  <KeyRound size={14} /> {busy ? 'Guardando…' : 'Guardar contraseña'}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

function SessionsPanel({ sessions, busy, filter, setFilter, onReload, setSelectedSession, morphingId }) {
  return (
    <section className="stack-md">
      <div className="row-between" style={{ gap: 14, flexWrap: 'wrap' }}>
        <div>
          <h2>Sesiones registradas</h2>
          <span className="section-label" style={{ display: 'block', marginTop: 4 }}>
            {sessions.length} mostradas · ordenadas por fecha descendente
          </span>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <div className="field" style={{ gap: 0 }}>
            <div style={{ position: 'relative' }}>
              <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--type-mute)' }} />
              <input
                className="input"
                style={{ paddingLeft: 30, minWidth: 240 }}
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtrar por paciente o clínico"
              />
            </div>
          </div>
          <button type="button" className="button button-ghost button-sm" onClick={onReload} disabled={busy}>
            <RefreshCw size={13} className={busy ? 'rotating' : ''} />
            Recargar
          </button>
        </div>
      </div>

      <div className="surface" style={{ overflow: 'hidden' }}>
        {busy && sessions.length === 0 && (
          <div style={{ padding: '14px 18px' }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} style={{
                display: 'grid',
                gridTemplateColumns: '1.6fr 1.4fr 1fr 1fr 16px',
                gap: 14,
                alignItems: 'center',
                padding: '14px 0',
                borderBottom: '1px solid var(--hairline)',
              }}>
                <div>
                  <ShimmerSkeleton width="65%" height={14} />
                  <div style={{ height: 6 }} />
                  <ShimmerSkeleton width="45%" height={11} />
                </div>
                <div>
                  <ShimmerSkeleton width="35%" height={11} />
                  <div style={{ height: 6 }} />
                  <ShimmerSkeleton width="60%" height={13} />
                </div>
                <div>
                  <ShimmerSkeleton width="45%" height={11} />
                  <div style={{ height: 6 }} />
                  <ShimmerSkeleton width="70%" height={13} />
                </div>
                <div>
                  <ShimmerSkeleton width="50%" height={11} />
                  <div style={{ height: 6 }} />
                  <ShimmerSkeleton width="60%" height={13} />
                </div>
                <ShimmerSkeleton width={16} height={16} />
              </div>
            ))}
          </div>
        )}
        {!busy && sessions.length === 0 && (
          <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--type-mute)', fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)' }}>
            No hay sesiones que coincidan.
          </div>
        )}
        {sessions.map((s) => {
          const isMorphing = morphingId === s.id;
          return (
          <motion.button
            key={s.id}
            layoutId={sessionLayoutId(s.id)}
            type="button"
            onClick={() => setSelectedSession(s)}
            className="admin-row"
            // Mientras esta fila está morpheando hacia el modal,
            // la hacemos invisible al render pero conservamos su espacio
            // — el modal "es" esta misma caja, así que no debe haber 2.
            animate={{ opacity: isMorphing ? 0 : 1 }}
            transition={{ duration: 0.15 }}
            style={{
              width: '100%',
              display: 'grid',
              gridTemplateColumns: '1.6fr 1.4fr 1fr 1fr auto',
              alignItems: 'center',
              gap: 14,
              padding: '14px 18px',
              borderBottom: '1px solid var(--hairline)',
              background: 'transparent',
              cursor: 'pointer',
              textAlign: 'left',
              borderRadius: 0,
              pointerEvents: isMorphing ? 'none' : 'auto',
            }}
          >
            <div>
              <div style={{ color: 'var(--type-hi)', fontWeight: 500 }}>
                {s.patient
                  ? `${s.patient.code}${[s.patient.last_name, s.patient.first_name].filter(Boolean).length
                      ? ` · ${[s.patient.last_name, s.patient.first_name].filter(Boolean).join(', ')}` : ''}`
                  : (s.patient_name || 'Sin paciente asociado')}
                {s.session_number ? <span className="patient-item-meta"> · sesión {s.session_number}</span> : null}
                {s.edicion_resumen && <span className="tag-mini" title="La curva tiene una versión editada">editada</span>}
                {s.revision?.apta === false && <span className="tag-mini is-alarm" title={s.revision.nota || 'Marcada no apta para el análisis'}>no apta</span>}
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)', color: 'var(--type-mute)' }}>
                {new Date(s.created_at).toLocaleString('es-AR')}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--type-med)' }}>Clínico</div>
              <div style={{ color: 'var(--type-hi)', fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>
                {s.owner?.display_name || emailToUsername(s.owner?.email) || '—'}
              </div>
            </div>
            <div>
              <div className="section-label">Z basal</div>
              <div className="numeric" style={{ color: 'var(--type-hi)', fontFamily: 'var(--font-mono)' }}>
                {(() => {
                  const z = s.edicion_resumen ? s.edicion_resumen.initial_impedance : s.initial_impedance;
                  return z != null ? `${Number(z).toFixed(2)} Ω` : '—';
                })()}
              </div>
            </div>
            <div>
              <div className="section-label">Duración</div>
              <div className="numeric" style={{ color: 'var(--type-hi)', fontFamily: 'var(--font-mono)' }}>
                {(s.edicion_resumen ? s.edicion_resumen.elapsed_time_str : s.elapsed_time_str) || '—'}
              </div>
            </div>
            <ChevronRight size={16} style={{ color: 'var(--type-mute)' }} />
          </motion.button>
        );})}
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

/* Sesiones anteriores al catálogo de campos: los datos vivían en columnas
 * fijas de `sessions`. Se muestran como "datos heredados" para no perderlos,
 * pero no se ofrecen al cargar una sesión nueva. */
const LEGACY_COLS = [
  ['patient_name',       'Nombre',                 'text'],
  ['patient_age',        'Edad',                   'number', 'años'],
  ['patient_gender',     'Sexo',                   'text'],
  ['patient_weight',     'Peso',                   'number', 'kg'],
  ['patient_height',     'Altura',                 'number', 'm'],
  ['patient_iliac_circ', 'Circ. suprailíaca',      'number', 'cm'],
  ['menstruation_info',  'Última menstruación',    'text'],
];

const hasLegacy = (s) => LEGACY_COLS.some(([k]) => s[k] !== null && s[k] !== undefined && s[k] !== '');

/**
 * Trae TODAS las filas de una consulta, en páginas.
 *
 * PostgREST corta en 1000 filas por request y `.limit()` no lo sube: es un
 * tope del servidor. Una medición de 70 min a 4 Hz son ~17.000 muestras, así
 * que sin paginar se perdía el 94 % de la sesión (y los exports salían
 * truncados sin avisar).
 *
 * `build()` tiene que devolver una consulta nueva en cada llamada: los query
 * builders de supabase-js se consumen al ejecutarse.
 */
async function fetchAllRows(build, { page = 1000, max = 500000, onProgress, intentos = 3 } = {}) {
  const out = [];
  for (let from = 0; from < max; from += page) {
    // Cada página se reintenta: un tropiezo de la red o de Supabase en la
    // página 9 de 15 no tiene que tirar abajo toda la descarga. Un error de
    // la consulta en sí (columna que no existe, permisos) no se reintenta.
    let data;
    for (let k = 1; ; k++) {
      const r = await build().range(from, from + page - 1);
      if (!r.error) { data = r.data; break; }
      const definitivo = /^(42|PGRST1|PGRST2)/.test(String(r.error.code || ''));
      if (definitivo || k >= intentos) throw r.error;
      await new Promise((ok) => setTimeout(ok, 600 * k));
    }
    if (!data || data.length === 0) break;
    out.push(...data);
    onProgress?.(out.length);
    if (data.length < page) break;   // última página
  }
  return out;
}

/** Cuántas muestras tiene la sesión según la base (null si no se pudo saber). */
async function contarMuestras(sessionId) {
  try {
    const { count, error } = await supabase
      .from('measurements')
      .select('id', { count: 'exact', head: true })
      .eq('session_id', sessionId);
    return error ? null : count;
  } catch {
    return null;
  }
}

/**
 * Aplica los valores del formulario sin perder lo que el catálogo ya no
 * conoce. Un campo eliminado de `field_definitions` deja huérfano su valor en
 * el JSON: si se guardara solo lo del catálogo, esa medición se borraría al
 * primer "Guardar". Los huérfanos se conservan; los campos vigentes sí se
 * pisan (incluido vaciarlos).
 *
 * Con el catálogo vacío —todavía cargando, o falló la consulta— devuelve el
 * original: es preferible no guardar nada a guardar `{}`.
 */
function mergeVals(original, catalogFields, values) {
  if (!catalogFields || catalogFields.length === 0) return original || {};
  const conocidas = new Set(catalogFields.map((f) => f.key));
  const huerfanos = Object.fromEntries(
    Object.entries(original || {}).filter(([k]) => !conocidas.has(k)),
  );
  return { ...huerfanos, ...coerceValues(catalogFields, values) };
}

function SessionDetailModal({ session, onClose, onSessionUpdated, onSessionDeleted }) {
  const [measurements, setMeasurements] = useState([]);
  const [events, setEvents]             = useState([]);
  const [fields, setFields]             = useState([]);
  const [busy, setBusy]                 = useState(true);
  const [loaded, setLoaded]             = useState(0);      // progreso de descarga
  const [esperadas, setEsperadas]       = useState(null);   // muestras según la base
  const [loadError, setLoadError]       = useState(null);
  const [intento, setIntento]           = useState(0);      // "Reintentar" vuelve a cargar
  const [avisoDescarga, setAvisoDescarga] = useState(null);
  const chartRef                        = useRef(null);
  const [mode, setMode]                 = useState('view'); // view | edit | curva
  const [saving, setSaving]             = useState(false);
  const [savingError, setSavingError]   = useState(null);
  const [askDelete, setAskDelete]       = useState(false);

  // Edición de la curva, apta / no apta y comentarios (sql/edicion_sesiones.sql)
  const [edicionInfo, setEdicionInfo]   = useState({ cargando: true, disponible: true, edicion: null, serie: [], error: null });
  const [revisionInfo, setRevisionInfo] = useState({ disponible: true, revision: null });
  const [comentarios, setComentarios]   = useState([]);
  const [comentariosOk, setComentariosOk] = useState(false);   // se leyeron bien
  const [conVadc, setConVadc]           = useState(true);      // measurements trajo voltage_v
  const [verOriginal, setVerOriginal]   = useState(false);
  const [elegirVersion, setElegirVersion] = useState(null);  // 'pdf' | 'csv' | 'txt' | null
  const [autorEdicion, setAutorEdicion] = useState(null);   // { id, data }
  const vivoRef = useRef(true);
  useEffect(() => () => { vivoRef.current = false; }, []);
  // Al entrar o salir del editor se arranca desde arriba del detalle
  const cardRef = useRef(null);
  useEffect(() => { if (cardRef.current) cardRef.current.scrollTop = 0; }, [mode]);

  const patient = session.patient || null;
  const legacy  = hasLegacy(session);

  // El catálogo se pide incluyendo los ocultos: un campo dado de baja después
  // de la medición igual tiene que poder mostrar su etiqueta.
  const patientFields = useMemo(() => fields.filter((f) => f.scope === 'patient'), [fields]);
  const sessionFields = useMemo(() => fields.filter((f) => f.scope === 'session'), [fields]);

  // Formulario de edición · valores dinámicos + resumen numérico de la sesión
  const [patientVals, setPatientVals] = useState(() => ({ ...(patient?.data || {}) }));
  const [sessionVals, setSessionVals] = useState(() => ({ ...(session.session_data || {}) }));
  const [notes, setNotes]             = useState(session.notes || '');
  const [editFields, setEditFields]   = useState({
    initial_impedance: session.initial_impedance ?? '',
    final_impedance:   session.final_impedance   ?? '',
    elapsed_time_str:  session.elapsed_time_str  || '',
    total_events:      session.total_events      ?? 0,
    ...Object.fromEntries(LEGACY_COLS.map(([k]) => [k, session[k] ?? ''])),
  });

  /** Edición, apta y comentarios · cada uno por su lado: si uno falla, los otros siguen. */
  const cargarExtras = useCallback(async () => {
    setEdicionInfo((p) => ({ ...p, cargando: true }));
    const [ed, rev, com] = await Promise.allSettled([
      cargarEdicion(supabase, session.id),
      cargarRevision(supabase, session.id),
      cargarComentarios(supabase, session.id),
    ]);
    if (!vivoRef.current) return;
    setEdicionInfo(ed.status === 'fulfilled'
      ? { cargando: false, error: null, ...ed.value }
      : { cargando: false, disponible: true, edicion: null, serie: [], error: ed.reason?.message || 'No se pudo leer la edición.' });
    if (rev.status === 'fulfilled') setRevisionInfo(rev.value);
    if (com.status === 'fulfilled') setComentarios(com.value.comentarios);
    // Si no se pudieron leer, el editor no los toca (guardar una lista vacía
    // los borraría)
    setComentariosOk(com.status === 'fulfilled' && com.value.disponible);
  }, [session.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setBusy(true);
      setLoaded(0);
      setEsperadas(null);
      setLoadError(null);
      setAvisoDescarga(null);

      // Los eventos se piden con tipo y volumen; si la base todavía no tiene
      // esas columnas (sesiones anteriores al protocolo) se reintenta con el
      // formato viejo en vez de dejar la lista vacía.
      const eventos = async () => {
        const q = (cols) => fetchAllRows(() => supabase
          .from('session_events')
          .select(cols)
          .eq('session_id', session.id)
          .order('event_number', { ascending: true }));
        try {
          return await q('event_number, elapsed_time, impedance, impedance_change, kind, amount_ml');
        } catch {
          return q('event_number, elapsed_time, impedance, impedance_change');
        }
      };

      // Una sesión de 4 h son ~57.000 muestras: hay que paginarlas. El orden
      // tiene que ser total o la paginación repite o saltea filas, así que se
      // desempata por `id`. Se pide también voltage_v (Vadc), que el editor
      // procesa junto con Z. Solo si la base dice que una columna NO EXISTE se
      // reintenta sin ella: ante cualquier otro error (red) se corta, porque
      // una serie sin Vadc guardada como edición perdería ese dato.
      const muestras = async () => {
        const build = (conV, conId) => () => {
          const q = supabase
            .from('measurements')
            .select(conV ? 'elapsed_time, impedance, rate, voltage_v' : 'elapsed_time, impedance, rate')
            .eq('session_id', session.id)
            .order('elapsed_time', { ascending: true });
          return conId ? q.order('id', { ascending: true }) : q;
        };
        const onProgress = (n) => { if (!cancelled) setLoaded(n); };
        const falta = (e, col) => String(e?.code) === '42703'
          && new RegExp(`\\b${col}\\b`, 'i').test(String(e?.message || ''));
        let conV = true;
        let conId = true;
        for (;;) {
          try {
            const filas = await fetchAllRows(build(conV, conId), { onProgress });
            if (!cancelled) setConVadc(conV);
            return filas;
          } catch (e) {
            if (conV && falta(e, 'voltage_v')) { conV = false; continue; }
            if (conId && falta(e, 'id')) { conId = false; continue; }
            throw e;
          }
        }
      };

      try {
        const total = await contarMuestras(session.id);
        if (!cancelled) setEsperadas(total);
        const [m, e, f] = await Promise.all([
          muestras(),
          eventos(),
          fetchFields(supabase, { includeInactive: true }).catch(() => []),
          cargarExtras(),
        ]);
        if (cancelled) return;
        // Control de integridad: lo que llegó tiene que ser lo que hay en la
        // base. Si no, no se muestra como si fuera la sesión entera.
        if (total != null && m.length !== total) {
          throw new Error(`Llegaron ${m.length.toLocaleString('es-AR')} de ${total.toLocaleString('es-AR')} muestras`);
        }
        setMeasurements(m);
        setEvents(e);
        setFields(f || []);
      } catch (err) {
        if (cancelled) return;
        setMeasurements([]);
        setLoadError(mensajeAuth(err, 'No se pudieron cargar las mediciones.'));
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => { cancelled = true; };
  }, [session.id, cargarExtras, intento]);

  const fmt = (n, d = 2) => (n == null ? '—' : Number(n).toFixed(d));

  /* ── versión editada ───────────────────────────────────────────────── */
  const edicion = edicionInfo.edicion;
  // Numerados en el orden de la sesión entera: C3 es C3 en la original y en la editada
  const comentariosNum = useMemo(
    () => [...comentarios].sort((a, b) => a.t_from - b.t_from).map((c, i) => ({ ...c, n: i + 1 })),
    [comentarios],
  );
  const editada = useMemo(() => {
    if (!edicion) return null;
    const serie = edicionInfo.serie;
    const tasa = tasaSerie(serie);
    const rec = edicion.stats?.recorte || [-Infinity, Infinity];
    return {
      serie: serie.map((s, i) => ({ ...s, rate: tasa[i] })),
      eventos: eventosDeEdicion(edicion, serie),
      comentarios: comentariosEnSerie(comentariosNum, { tCero: edicion.t_cero || 0, lo: rec[0], hi: rec[1] }),
      lo: rec[0],
      hi: rec[1],
    };
  }, [edicion, edicionInfo.serie, comentariosNum]);

  // Lo que se muestra como principal: la editada si existe
  const principal = editada
    ? { measurements: editada.serie, events: editada.eventos, comments: editada.comentarios }
    : { measurements, events, comments: comentariosNum };

  const fondoOriginal = useMemo(() => {
    if (!editada || !verOriginal) return null;
    const t0 = edicion.t_cero || 0;
    return measurements
      .filter((m) => m.elapsed_time >= editada.lo && m.elapsed_time <= editada.hi)
      .map((m) => ({ elapsed_time: m.elapsed_time - t0, impedance: m.impedance }));
  }, [editada, verOriginal, measurements, edicion]);

  const periodo = useMemo(() => periodoMuestreo(measurements), [measurements]);
  const lineasEdicion = useMemo(
    () => (edicion ? describirEdicion(edicion.params, { tCero: edicion.t_cero, periodo }) : []),
    [edicion, periodo],
  );

  // Quién editó · solo se muestra acá, en el detalle
  useEffect(() => {
    const id = edicion?.edited_by;
    if (!id) return undefined;
    let ok = true;
    supabase.from('profiles').select('display_name, email').eq('id', id).maybeSingle()
      .then(({ data }) => { if (ok) setAutorEdicion({ id, data: data || null }); });
    return () => { ok = false; };
  }, [edicion?.edited_by]);
  const autor = autorEdicion && autorEdicion.id === edicion?.edited_by ? autorEdicion.data : null;

  const resumen = edicion
    ? {
      basal: edicion.initial_impedance,
      final: edicion.final_impedance,
      duracion: edicion.elapsed_time_str,
      eventos: edicion.total_events ?? editada?.eventos.length ?? 0,
    }
    : {
      basal: session.initial_impedance,
      final: session.final_impedance,
      duracion: session.elapsed_time_str,
      eventos: session.total_events ?? events.length,
    };

  /** Agua total ingerida · se recalcula sumando los eventos, no se guarda suelta. */
  const aguaDe = (lista) => {
    const ml = (lista || [])
      .filter((e) => e.kind === 'water' && Number.isFinite(Number(e.amount_ml)))
      .reduce((acc, e) => acc + Number(e.amount_ml), 0);
    return ml > 0 ? ml : null;
  };
  const aguaTotal = useMemo(() => aguaDe(principal.events), [principal.events]);

  const handleSave = async () => {
    setSaving(true);
    setSavingError(null);
    try {
      const payload = {
        session_data:      mergeVals(session.session_data, sessionFields, sessionVals),
        notes:             notes.trim() || null,
        initial_impedance: editFields.initial_impedance === '' ? null : parseFloat(editFields.initial_impedance),
        final_impedance:   editFields.final_impedance === '' ? null : parseFloat(editFields.final_impedance),
        elapsed_time_str:  editFields.elapsed_time_str || null,
        total_events:      editFields.total_events === '' ? 0 : parseInt(editFields.total_events) || 0,
      };
      // Las columnas viejas solo se tocan si esta sesión las usaba
      if (legacy) {
        LEGACY_COLS.forEach(([k, , tipo]) => {
          const v = editFields[k];
          payload[k] = v === '' || v == null
            ? null
            : tipo === 'number' ? Number(v) : String(v);
        });
      }

      const { error: err } = await supabase
        .from('sessions')
        .update(payload)
        .eq('id', session.id);
      if (err) throw err;

      // La ficha del paciente es compartida por todas sus sesiones: se guarda
      // aparte, en `patients.data`.
      if (patient?.id && patientFields.length > 0) {
        await updatePatient(supabase, patient.id, {
          data: mergeVals(patient.data, patientFields, patientVals),
        });
      }

      await onSessionUpdated?.(session.id);
      setMode('view');
    } catch (e) {
      setSavingError(e.message || 'No se pudieron guardar los cambios.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const ok = await onSessionDeleted?.(session.id);
    if (ok) setAskDelete(false);
  };

  /* ── Export handlers ────────────────────────────────────────────── */

  // Mismo formato que usa el export en vivo: código, nombre, notas y la lista
  // de campos con su etiqueta. Se arma desde el catálogo, no desde columnas
  // fijas, para que los reportes reflejen lo que realmente se midió.
  const buildPatient = (eventosVersion) => {
    const pData = patient?.data || {};
    const sData = session.session_data || {};
    const agua = aguaDe(eventosVersion);

    const campos = [
      ...patientFields
        .filter((f) => pData[f.key] !== undefined && pData[f.key] !== '')
        .map((f) => ({ label: f.label, unit: f.unit, value: pData[f.key] })),
      ...sessionFields
        .filter((f) => sData[f.key] !== undefined && sData[f.key] !== '')
        .map((f) => ({ label: f.label, unit: f.unit, value: sData[f.key] })),
      ...(agua != null ? [{ label: 'Agua ingerida (eventos)', unit: 'ml', value: agua }] : []),
      // Sesiones viejas: se agregan al final para no perder el dato histórico
      ...(legacy ? LEGACY_COLS
        .filter(([k]) => session[k] !== null && session[k] !== undefined && session[k] !== '')
        .map(([k, label, , unit]) => ({ label, unit, value: session[k] })) : []),
    ];

    if (!patient && campos.length === 0 && !session.notes) return null;

    return {
      codigo: patient?.code || 'N/A',
      nombre: patient
        ? [patient.last_name, patient.first_name].filter(Boolean).join(', ') || 'N/A'
        : (session.patient_name || 'N/A'),
      notas:  session.notes || '',
      campos,
      sessionData: sData,
    };
  };

  /** Todo lo que cambia entre bajar la original o la editada. */
  const datosVersion = (v) => {
    const revision = revisionInfo.revision;
    const lineaApta = revision?.apta === false
      ? [`Marcada NO APTA para el análisis${revision.nota ? `: ${revision.nota}` : '.'}`]
      : [];
    if (v === 'editada' && editada) {
      return {
        sufijo: '_editada',
        measurements: editada.serie,
        events: editada.eventos,
        comments: editada.comentarios,
        editada: true,
        stats: {
          initialZ: edicion.initial_impedance,
          finalZ: edicion.final_impedance,
          elapsedStr: edicion.elapsed_time_str,
          eventCount: editada.eventos.length,
          samples: editada.serie.length,
        },
        version: {
          etiqueta: 'Editada',
          lineas: [
            'Curva editada a partir de la medición original, que se conserva sin cambios.',
            ...lineasEdicion,
            ...lineaApta,
          ],
        },
      };
    }
    return {
      sufijo: edicion ? '_original' : '',
      measurements,
      events,
      comments: comentariosNum,
      editada: false,
      stats: {
        initialZ:   session.initial_impedance,
        finalZ:     session.final_impedance,
        elapsedStr: session.elapsed_time_str,
        eventCount: session.total_events ?? events.length,
        samples:    measurements.length,
      },
      version: edicion || lineaApta.length
        ? {
          etiqueta: 'Original',
          lineas: [
            ...(edicion ? ['Curva tal como se midió. Esta sesión tiene una versión editada, que es la principal.'] : []),
            ...lineaApta,
          ],
        }
        : null,
    };
  };

  const safeSlug = () => {
    // El código del paciente es el identificador del dataset; el nombre suelto
    // solo se usa para sesiones viejas sin ficha asociada.
    const base = patient?.code
      ? `${patient.code}${session.session_number ? `_s${session.session_number}` : ''}`
      : (session.patient_name || 'sin_identificar');
    const name = base
      .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const date = new Date(session.created_at).toISOString().slice(0, 10);
    return `${name}_${date}`;
  };

  const descargar = (formato, v) => {
    setElegirVersion(null);
    setAvisoDescarga(null);
    const d = datosVersion(v);
    // Nunca un archivo vacío: si no hay muestras cargadas, se avisa y no se baja nada
    if (!d.measurements || d.measurements.length === 0) {
      setAvisoDescarga(busy
        ? 'Todavía se están cargando las muestras: esperá a que aparezca la curva.'
        : 'No hay muestras cargadas para descargar.');
      return;
    }
    const nombre = `chidori_${safeSlug()}${d.sufijo}`;
    try {
      if (formato === 'pdf') {
        exportPDF({
          filename: `${nombre}.pdf`,
          patient: buildPatient(d.events),
          stats: d.stats,
          measurements: d.measurements,
          events: d.events,
          calibration: calibracionDelReporte(session),
          // El gráfico se re-rinde en paleta clara: el canvas de pantalla es
          // transparente y de tema oscuro, ilegible sobre una hoja blanca.
          chartImage: renderChartPNG({ measurements: d.measurements, events: d.events, comments: d.comments }),
          version: d.version,
          comments: d.comments,
        });
      } else if (formato === 'csv') {
        exportCSV({ filename: `${nombre}.csv`, measurements: d.measurements, comments: d.comments, editada: d.editada });
      } else {
        exportTXT({
          filename: `${nombre}.txt`,
          patient: buildPatient(d.events),
          stats: d.stats,
          measurements: d.measurements,
          events: d.events,
          version: d.version,
          comments: d.comments,
        });
      }
    } catch (err) {
      setAvisoDescarga(err?.message || 'No se pudo generar el archivo.');
    }
  };
  // Con edición se pregunta cuál; sin edición se baja la única que hay
  const pedirDescarga = (formato) => (edicion ? setElegirVersion(formato) : descargar(formato, 'original'));

  // Se descarga solo con la sesión entera en memoria (y la edición, si hay)
  const motivoSinDescarga = busy || edicionInfo.cargando
    ? `Cargando muestras${loaded > 0 ? ` · ${loaded.toLocaleString('es-AR')}${esperadas ? ` de ${esperadas.toLocaleString('es-AR')}` : ''}` : ''}…`
    : loadError ? 'No se pudieron leer todas las muestras: tocá Reintentar'
      : measurements.length === 0 ? 'Esta sesión no tiene muestras guardadas'
        : null;
  const puedeDescargar = motivoSinDescarga == null;

  const puedeEditarCurva = !busy && !edicionInfo.cargando && edicionInfo.disponible
    && !edicionInfo.error && !loadError && conVadc && measurements.length >= 2;

  /* ── Render ─────────────────────────────────────────────────────── */

  return (
    <>
      <motion.div
        className="modal-veil"
        onClick={mode === 'curva' ? undefined : onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
      >
        <motion.div
          ref={cardRef}
          layoutId={sessionLayoutId(session.id)}
          className="modal-card modal-wide morph-card"
          onClick={(e) => e.stopPropagation()}
          style={{ maxWidth: mode === 'curva' ? 1180 : 820 }}
          transition={{ type: 'spring', stiffness: 260, damping: 30 }}
        >
          <div className="modal-head" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {mode === 'curva' && 'Editar curva · '}
                {session.patient
                  ? `${session.patient.code}${[session.patient.last_name, session.patient.first_name].filter(Boolean).length
                      ? ` · ${[session.patient.last_name, session.patient.first_name].filter(Boolean).join(', ')}` : ''}`
                  : (session.patient_name || 'Sesión sin paciente asociado')}
                {session.session_number ? ` · sesión ${session.session_number}` : ''}
              </h3>
              <span className="section-label" style={{ display: 'block', marginTop: 4 }}>
                {new Date(session.created_at).toLocaleString('es-AR')} ·
                clínico: {session.owner?.display_name || emailToUsername(session.owner?.email) || '—'}
              </span>
            </div>

            <div className="row" style={{ gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}>
              {mode === 'view' && (
                <>
                  <button
                    type="button"
                    className="button button-ghost button-sm"
                    onClick={() => { setMode('curva'); setElegirVersion(null); }}
                    disabled={!puedeEditarCurva}
                    title={!edicionInfo.disponible ? AVISO_SQL
                      : busy || edicionInfo.cargando ? 'Cargando la sesión…'
                        : edicionInfo.error || loadError ? 'No se pudo leer la sesión entera: no se puede editar ahora'
                          : !conVadc ? 'La base no devolvió Vadc (voltage_v): no se edita para no perderlo'
                            : 'Recortar, sacar tramos, suavizar, fijar basal/final, corregir eventos y comentar la curva'}
                  >
                    <PenLine size={13} />
                    Editar curva
                  </button>
                  <button
                    type="button"
                    className="button button-ghost button-sm"
                    onClick={() => {
                      // Desde lo guardado: el editor de curva pudo haber cambiado las notas
                      setNotes(session.notes || '');
                      setMode('edit');
                      setSavingError(null);
                    }}
                    disabled={busy}
                    title={busy ? 'Cargando los campos configurados…' : 'Editar los datos de esta sesión'}
                  >
                    <Pencil size={13} />
                    Editar datos
                  </button>
                </>
              )}
              {mode === 'edit' && (
                <button
                  type="button"
                  className="button button-ghost button-sm"
                  onClick={() => setMode('view')}
                  disabled={saving}
                >
                  Cancelar edición
                </button>
              )}

              {/* Download menu inline · 3 botones compactos */}
              {mode === 'view' && (
                <>
                  <button
                    type="button"
                    className={`button button-ghost button-sm${elegirVersion === 'pdf' ? ' is-pressed' : ''}`}
                    onClick={() => pedirDescarga('pdf')}
                    disabled={!puedeDescargar}
                    title={motivoSinDescarga || 'Descargar reporte PDF'}
                  >
                    <FileText size={13} /> PDF
                  </button>
                  <button
                    type="button"
                    className={`button button-ghost button-sm${elegirVersion === 'csv' ? ' is-pressed' : ''}`}
                    onClick={() => pedirDescarga('csv')}
                    disabled={!puedeDescargar}
                    title={motivoSinDescarga || 'Descargar datos (CSV)'}
                  >
                    <Table size={13} /> CSV
                  </button>
                  <button
                    type="button"
                    className={`button button-ghost button-sm${elegirVersion === 'txt' ? ' is-pressed' : ''}`}
                    onClick={() => pedirDescarga('txt')}
                    disabled={!puedeDescargar}
                    title={motivoSinDescarga || 'Descargar texto plano'}
                  >
                    <FileType2 size={13} /> TXT
                  </button>
                </>
              )}

              {mode !== 'curva' && (
                <button
                  type="button"
                  className="button button-sm"
                  onClick={() => setAskDelete(true)}
                  title="Eliminar esta sesión y sus datos"
                  style={{ borderColor: 'var(--alarm-line)', color: 'var(--alarm)' }}
                >
                  <Trash2 size={13} />
                  Eliminar
                </button>
              )}

              <button
                type="button"
                className="icon-button"
                onClick={mode === 'curva' ? () => setMode('view') : onClose}
                aria-label={mode === 'curva' ? 'Salir del editor sin guardar' : 'Cerrar'}
                title={mode === 'curva' ? 'Salir del editor sin guardar' : 'Cerrar'}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {elegirVersion && (
            <div className="version-chooser">
              <span>¿Qué versión descargás en {elegirVersion.toUpperCase()}?</span>
              <button type="button" className="button button-primary button-sm" onClick={() => descargar(elegirVersion, 'editada')}>
                Editada
              </button>
              <button type="button" className="button button-sm" onClick={() => descargar(elegirVersion, 'original')}>
                Original
              </button>
              <button type="button" className="button button-ghost button-sm" onClick={() => setElegirVersion(null)}>
                Cancelar
              </button>
            </div>
          )}

          <div className="modal-body stack-md">
            {savingError && (
              <div className="auth-feedback err">{savingError}</div>
            )}
            {loadError && (
              <div className="auth-feedback err" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <span>
                  {loadError.replace(/\.\s*$/, '')}. No se muestran ni se descargan muestras hasta tenerlas todas.
                </span>
                <button type="button" className="button button-sm" onClick={() => setIntento((n) => n + 1)}>
                  <RefreshCw size={13} /> Reintentar
                </button>
              </div>
            )}
            {avisoDescarga && !loadError && (
              <div className="auth-feedback err">{avisoDescarga}</div>
            )}
            {!busy && !loadError && measurements.length === 0 && mode === 'view' && (
              <div className="auth-feedback err">
                Esta sesión no tiene muestras guardadas en la base: no hay nada para graficar ni descargar.
              </div>
            )}
            {edicionInfo.error && (
              <div className="auth-feedback err">
                No se pudo leer la versión editada ({edicionInfo.error}). Se muestra la original.
              </div>
            )}

            {mode === 'curva' ? (
              <CurveEditor
                supabase={supabase}
                session={session}
                original={measurements}
                eventosOriginales={events}
                edicion={edicion}
                comentarios={comentariosNum}
                comentariosCargados={comentariosOk}
                onCancel={() => setMode('view')}
                onSaved={async () => {
                  await cargarExtras();
                  await onSessionUpdated?.(session.id);
                  if (vivoRef.current) setMode('view');
                }}
              />
            ) : mode === 'view' ? (
              <>
                {edicion && (
                  <div className="edit-banner">
                    <div style={{ minWidth: 0 }}>
                      <span className="tag-mini">editada</span>
                      <span>
                        Se muestra la curva editada; la original está intacta.
                        {edicion.n_interpoladas > 0 && ` ${edicion.n_interpoladas.toLocaleString('es-AR')} puntos interpolados.`}
                      </span>
                      <span className="field-hint" style={{ display: 'block', marginTop: 4 }}>
                        Editada por {autor?.display_name || emailToUsername(autor?.email) || 'una cuenta'} ·{' '}
                        {new Date(edicion.edited_at).toLocaleString('es-AR')}
                      </span>
                      {lineasEdicion.length > 0 && (
                        <ul className="edit-ops">
                          {lineasEdicion.map((l) => <li key={l}>{l}</li>)}
                        </ul>
                      )}
                    </div>
                  </div>
                )}

                <div className="readout" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                  <div className="readout-cell">
                    <span className="readout-label">Z basal</span>
                    <span className="readout-value numeric" style={{ fontSize: 'var(--t-xl)' }}>{fmt(resumen.basal)} Ω</span>
                  </div>
                  <div className="readout-cell">
                    <span className="readout-label">Z final</span>
                    <span className="readout-value numeric" style={{ fontSize: 'var(--t-xl)' }}>{fmt(resumen.final)} Ω</span>
                  </div>
                  <div className="readout-cell">
                    <span className="readout-label">Duración</span>
                    <span className="readout-value numeric" style={{ fontSize: 'var(--t-xl)' }}>{resumen.duracion || '—'}</span>
                  </div>
                  <div className="readout-cell">
                    <span className="readout-label">Eventos</span>
                    <span className="readout-value numeric" style={{ fontSize: 'var(--t-xl)' }}>{resumen.eventos}</span>
                  </div>
                </div>

                {/* La curva primero: es la lectura de la sesión. El resto son
                    los datos que la contextualizan, y el volcado crudo va
                    plegado al final. */}
                <SessionChart
                  ref={chartRef}
                  measurements={principal.measurements}
                  events={principal.events}
                  comments={principal.comments}
                  fondo={fondoOriginal}
                  titulo={edicion ? 'Curva editada' : 'Curva de la sesión'}
                  busy={busy || edicionInfo.cargando}
                  loaded={loaded}
                  esperadas={esperadas}
                  accesorio={edicion ? (
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      onClick={() => setVerOriginal((v) => !v)}
                      title="La original en gris, detrás de la editada"
                    >
                      {verOriginal ? <EyeOff size={13} /> : <Eye size={13} />}
                      {verOriginal ? 'Ocultar original' : 'Mostrar original'}
                    </button>
                  ) : null}
                />

                <ReviewPanel
                  key={revisionInfo.revision?.updated_at || 'sin-revision'}
                  disponible={revisionInfo.disponible}
                  revision={revisionInfo.revision}
                  onGuardar={async (cambios) => {
                    const r = await guardarRevision(supabase, session.id, cambios);
                    if (vivoRef.current) setRevisionInfo({ disponible: true, revision: r });
                    await onSessionUpdated?.(session.id);
                  }}
                />

                {!edicionInfo.disponible && (
                  <span className="field-hint">{AVISO_SQL}</span>
                )}

                <FieldGrid
                  title="Ficha del paciente"
                  fields={patientFields}
                  values={patient?.data}
                  empty={patient ? 'Sin datos cargados en la ficha.' : null}
                />

                <FieldGrid
                  title="Datos de esta sesión"
                  fields={sessionFields}
                  values={session.session_data}
                  extra={aguaTotal != null
                    ? [{ label: 'Agua ingerida', unit: 'ml', value: aguaTotal, hint: 'sumada de los eventos' }]
                    : []}
                  empty="No se completaron los datos de la sesión al exportar."
                />

                {/* Sesiones anteriores al catálogo de campos */}
                {legacy && (
                  <FieldGrid
                    title="Datos heredados"
                    hint="Cargados con el formato anterior, antes de los campos configurables."
                    extra={LEGACY_COLS
                      .filter(([k]) => session[k] !== null && session[k] !== undefined && session[k] !== '')
                      .map(([k, label, , unit]) => ({ label, unit, value: session[k] }))}
                  />
                )}

                {session.notes && (
                  <div>
                    <span className="section-label">Notas de la sesión</span>
                    <p className="notes-readout">{session.notes}</p>
                  </div>
                )}

                {principal.comments.length > 0 && (
                  <CommentsList comments={principal.comments} editada={Boolean(editada)} total={comentariosNum.length} />
                )}

                {principal.events.length > 0 && <EventsList events={principal.events} fmt={fmt} />}
                <MeasurementsTable
                  busy={busy}
                  measurements={principal.measurements}
                  fmt={fmt}
                  loaded={loaded}
                  editada={Boolean(editada)}
                />
              </>
            ) : (
              <EditForm
                editFields={editFields}
                setEditFields={setEditFields}
                patientFields={patientFields}
                patientVals={patientVals}
                setPatientVals={setPatientVals}
                sessionFields={sessionFields}
                sessionVals={sessionVals}
                setSessionVals={setSessionVals}
                notes={notes}
                setNotes={setNotes}
                patient={patient}
                legacy={legacy}
                saving={saving}
                onSave={handleSave}
                editada={Boolean(edicion)}
              />
            )}
          </div>
        </motion.div>
      </motion.div>

      <ConfirmModal
        open={askDelete}
        title="Eliminar sesión"
        body={
          <>
            <p style={{ marginBottom: 10 }}>
              Esta acción elimina la sesión de{' '}
              <strong>{patientLabel(patient) || session.patient_name || 'paciente sin identificar'}</strong>,
              todas sus mediciones ({measurements.length} puntos) y eventos asociados ({events.length}).
              {edicion && ' También su versión editada.'}
              {' '}No se puede deshacer.
            </p>
            <p>Mantenga presionado el botón para confirmar.</p>
          </>
        }
        actionLabel="Mantener para eliminar"
        onCancel={() => setAskDelete(false)}
        onConfirm={handleDelete}
        holdMs={1800}
      />
    </>
  );
}

/**
 * Apta / no apta para el análisis.
 *
 * Por defecto toda sesión es apta (no hay fila). Quien edita la puede sacar
 * del análisis, con un texto libre opcional. Es independiente de la edición:
 * vale para cualquier sesión y queda aunque se vuelva al original. En el EDA
 * manda sobre etiquetas_manuales.csv; las exclusiones automáticas del EDA
 * siguen aplicando igual.
 */
function ReviewPanel({ disponible, revision, onGuardar }) {
  const apta = revision ? revision.apta : true;
  const [nota, setNota] = useState(revision?.nota || '');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const [listo, setListo] = useState(false);

  if (!disponible) return null;

  const guardar = async (nuevaApta, nuevaNota = nota) => {
    setGuardando(true);
    setError(null);
    setListo(false);
    try {
      await onGuardar({ apta: nuevaApta, nota: nuevaApta ? null : nuevaNota });
      setListo(true);
    } catch (e) {
      setError(e.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="review-panel">
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <span className="section-label">Análisis</span>
        <div className="segment" role="radiogroup" aria-label="Apta para el análisis" style={{ width: 'fit-content' }}>
          <button type="button" role="radio" aria-checked={apta}
            className={`segment-item ${apta ? 'active' : ''}`}
            disabled={guardando} onClick={() => !apta && guardar(true)}>
            Apta
          </button>
          <button type="button" role="radio" aria-checked={!apta}
            className={`segment-item ${!apta ? 'active is-alarm' : ''}`}
            disabled={guardando} onClick={() => apta && guardar(false)}>
            No apta
          </button>
        </div>
        <span className="field-hint">
          {guardando ? 'Guardando…' : listo ? 'Guardado.' : apta
            ? 'Entra al análisis (por defecto entran todas).'
            : 'No entra al análisis, aunque el EDA la considere buena.'}
        </span>
      </div>
      {!apta && (
        <textarea
          className="input"
          rows={2}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          onBlur={() => { if ((nota.trim() || null) !== (revision?.nota || null)) guardar(false, nota); }}
          placeholder="Por qué, si querés dejarlo escrito (opcional)"
          style={{ resize: 'vertical', marginTop: 8, fontFamily: 'inherit', lineHeight: 1.45 }}
        />
      )}
      {error && <div className="auth-feedback err" style={{ marginTop: 8 }}>{error}</div>}
    </div>
  );
}

/** Comentarios anclados, en la base de tiempo de la curva que se está viendo. */
function CommentsList({ comments, editada, total }) {
  return (
    <Collapsible
      title={`Comentarios en la curva (${comments.length})`}
      meta={editada && comments.length < total
        ? `${total - comments.length} quedaron fuera del recorte`
        : 'C1, C2… en el gráfico'}
      defaultOpen
    >
      <div className="surface" style={{ padding: '6px 16px' }}>
        {comments.map((c) => (
          <div key={c.id} className="comment-row">
            <span className="editor-badge">C{c.n}</span>
            <span className="numeric mute" style={{ minWidth: 104 }}>
              {fmtTiempo(c.t_from)}{c.t_to != null ? `–${fmtTiempo(c.t_to)}` : ''}
            </span>
            <span style={{ whiteSpace: 'pre-wrap' }}>{c.body}</span>
          </div>
        ))}
      </div>
    </Collapsible>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

/**
 * Tabla de muestras · virtualizada.
 *
 * Están TODAS las filas disponibles, pero solo se montan en el DOM las que
 * entran en la ventana visible más un margen. Una sesión de 4 h son ~57.000
 * muestras: pintarlas todas congela el navegador varios segundos y no aporta
 * nada, porque solo se ven doce a la vez.
 */
const ROW_H = 26;   // alto fijo · es lo que permite calcular qué filas mostrar

/**
 * Sección plegable.
 *
 * El detalle de una sesión es largo (curva + miles de muestras + eventos):
 * el listado crudo se guarda plegado para que lo primero que se vea sea la
 * lectura de la medición, no la planilla.
 */
function Collapsible({ title, meta, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        className="collapsible-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <ChevronDown
          size={14}
          style={{
            transform: `rotate(${open ? 0 : -90}deg)`,
            transition: 'transform var(--dur-fast, 120ms) ease',
            flexShrink: 0,
          }}
        />
        <span className="section-label" style={{ margin: 0 }}>{title}</span>
        {meta && <span className="field-hint" style={{ margin: 0 }}>{meta}</span>}
      </button>
      {open && <div style={{ marginTop: 8 }}>{children}</div>}
    </div>
  );
}

function MeasurementsTable({ busy, measurements, fmt, loaded = 0, editada = false }) {
  const VIEW_H  = 280;
  const OVERSCAN = 12;
  const [scrollTop, setScrollTop] = useState(0);

  const total  = measurements.length;
  const first  = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const count  = Math.ceil(VIEW_H / ROW_H) + OVERSCAN * 2;
  const visible = measurements.slice(first, first + count);

  const cols = editada ? '1fr 1fr 1fr 0.6fr' : '1fr 1fr 1fr';
  const cell = { padding: '0 14px', display: 'flex', alignItems: 'center', height: ROW_H };

  return (
    <Collapsible
      title={`Mediciones${editada ? ' de la editada' : ''} (${total.toLocaleString('es-AR')})`}
      meta={busy
        ? (loaded > 0 ? `descargando ${loaded.toLocaleString('es-AR')}…` : 'descargando…')
        : 'ver la tabla de muestras'}
    >
      <div className="surface" style={{ overflow: 'hidden' }}>
        {/* Encabezado fuera del scroll: queda fijo sin trucos de sticky */}
        {!busy && total > 0 && (
          <div style={{
            display: 'grid', gridTemplateColumns: cols,
            fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)',
            color: 'var(--type-mute)', borderBottom: '1px solid var(--hairline)',
          }}>
            <span style={{ ...cell, height: 30 }}>t (s)</span>
            <span style={{ ...cell, height: 30, justifyContent: 'flex-end' }}>Z (Ω)</span>
            <span style={{ ...cell, height: 30, justifyContent: 'flex-end' }}>dZ/dt (Ω/min)</span>
            {editada && <span style={{ ...cell, height: 30, justifyContent: 'flex-end' }}>interp.</span>}
          </div>
        )}

        {busy && (
          <div style={{ padding: '14px 18px' }}>
            <ShimmerSkeleton rows={5} height={12} gap={10} />
          </div>
        )}

        {!busy && total === 0 && (
          <div style={{ padding: 20, color: 'var(--type-mute)', fontSize: 'var(--t-xs)' }}>
            Sin mediciones registradas.
          </div>
        )}

        {!busy && total > 0 && (
          <div
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            style={{ maxHeight: VIEW_H, overflowY: 'auto' }}
          >
            {/* Espaciador del alto real: mantiene la barra de scroll honesta */}
            <div style={{ height: total * ROW_H, position: 'relative' }}>
              <div style={{
                position: 'absolute', top: first * ROW_H, left: 0, right: 0,
                fontFamily: 'var(--font-mono)', fontSize: 'var(--t-xs)',
              }}>
                {visible.map((m, i) => (
                  <div
                    key={first + i}
                    style={{
                      display: 'grid', gridTemplateColumns: cols,
                      borderTop: '1px solid var(--hairline)',
                    }}
                  >
                    <span style={{ ...cell, color: 'var(--type-med)' }}>{fmt(m.elapsed_time, 1)}</span>
                    <span style={{ ...cell, justifyContent: 'flex-end', color: 'var(--type-hi)' }}>{fmt(m.impedance, 3)}</span>
                    <span style={{ ...cell, justifyContent: 'flex-end', color: 'var(--type-med)' }}>{fmt(m.rate, 2)}</span>
                    {editada && (
                      <span style={{ ...cell, justifyContent: 'flex-end', color: 'var(--amber)' }}>{m.interpolated ? 'sí' : ''}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Collapsible>
  );
}

function EventsList({ events, fmt }) {
  // Mismo código visual que la línea de tiempo en vivo: una sesión archivada
  // se lee igual que una recién tomada.
  // [clase de fila, clase del tag, texto]
  const tag = (e) => {
    const ml = Number(e.amount_ml);
    switch (e.kind) {
      case 'disconnect': return ['is-disconnect', 'is-down', 'Desconexión'];
      case 'reconnect':  return ['is-reconnect', 'is-up', 'Reconexión'];
      case 'gap':        return ['is-gap', 'is-gap', `Microcorte · ${fmt(e.impedance_change, 1)} s`];
      case 'water':      return ['is-water', 'is-water', `Ingesta${Number.isFinite(ml) ? ` · ${ml} ml` : ''}`];
      case 'void':       return ['is-void', 'is-void', `Micción${Number.isFinite(ml) ? ` · ${ml} ml` : ''}`];
      default:           return null;
    }
  };

  return (
    <Collapsible
      title={`Eventos marcados (${events.length})`}
      meta="marcas, ingestas, micciones y cortes"
      defaultOpen={events.length <= 12}
    >
      <div className="surface">
        <ol className="timeline" style={{ padding: '0 18px', maxHeight: 300, overflowY: 'auto' }}>
          {events.map((e) => {
            const t = tag(e);
            const sinZ = e.kind === 'disconnect' || e.kind === 'reconnect' || e.impedance == null;
            return (
              <li className={`timeline-row${t ? ` ${t[0]}` : ''}`} key={`${e.event_number}-${e.kind}`}>
                <span className="timeline-id">#{String(e.event_number).padStart(2, '0')} · {fmt(e.elapsed_time, 0)} s</span>
                <span className="timeline-z numeric">
                  {e.fuera_del_recorte
                    ? <span className="field-hint">fuera del recorte</span>
                    : sinZ ? '—' : `${fmt(e.impedance)} Ω`}
                </span>
                {t ? (
                  <span className={`timeline-tag ${t[1]}`}>{t[2]}</span>
                ) : (
                  <span className={`timeline-delta numeric ${e.impedance_change == null ? '' : (e.impedance_change < 0 ? 'neg' : 'pos')}`}>
                    {e.impedance_change != null
                      ? `${e.impedance_change > 0 ? '+' : ''}${fmt(e.impedance_change)} Ω`
                      : '—'}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </Collapsible>
  );
}

/**
 * Bloque de solo lectura generado desde el catálogo.
 *
 * `fields` + `values` dibuja los campos configurados; `extra` permite sumar
 * valores calculados (el agua total) o heredados sin inventarles una
 * definición en la tabla.
 */
function FieldGrid({ title, hint, fields = [], values = {}, extra = [], empty = null }) {
  const v = values || {};
  const items = [
    ...fields
      .filter((f) => v[f.key] !== undefined && v[f.key] !== null && v[f.key] !== '')
      .map((f) => ({ label: f.label, unit: f.unit, value: v[f.key], type: f.type })),
    ...extra,
  ];

  if (items.length === 0) {
    if (!empty) return null;
    return (
      <div>
        <span className="section-label">{title}</span>
        <span className="field-hint" style={{ display: 'block', marginTop: 6 }}>{empty}</span>
      </div>
    );
  }

  const render = (it) => {
    if (it.type === 'boolean' || typeof it.value === 'boolean') return it.value ? 'Sí' : 'No';
    return `${it.value}${it.unit ? ` ${it.unit}` : ''}`;
  };

  // Cada campo es una celda con su etiqueta arriba: así el bloque tolera
  // cualquier cantidad de campos (el catálogo es abierto) sin desalinearse.
  return (
    <div>
      <span className="section-label">{title}</span>
      {hint && <span className="field-hint" style={{ display: 'block', marginTop: 4 }}>{hint}</span>}
      <div className="fact-grid">
        {items.map((it) => (
          <div className="fact-cell" key={it.label}>
            <span className="fact-label">{it.label}</span>
            <strong className={typeof it.value === 'number' ? 'numeric' : ''}>{render(it)}</strong>
            {it.hint && <span className="field-hint">{it.hint}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Edición de una sesión archivada.
 *
 * Los formularios salen del catálogo de campos, igual que en la toma de datos:
 * lo que se agregue o quite desde "Campos que se miden" aparece acá solo. La
 * ficha del paciente se guarda en `patients` (la comparten todas sus sesiones)
 * y el resto en la sesión.
 */
function EditForm({
  editFields, setEditFields,
  patientFields, patientVals, setPatientVals,
  sessionFields, sessionVals, setSessionVals,
  notes, setNotes, patient, legacy, saving, onSave, editada = false,
}) {
  const set = (k) => (e) => setEditFields((prev) => ({ ...prev, [k]: e.target.value }));

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="stack-md">
      {patient ? (
        <div>
          <span className="section-label">Ficha de {patientLabel(patient)}</span>
          <span className="field-hint" style={{ display: 'block', margin: '4px 0 10px' }}>
            Estos datos son del paciente: al cambiarlos se actualizan en todas sus sesiones.
          </span>
          <DynamicFields
            fields={patientFields}
            values={patientVals}
            onChange={(k, v) => setPatientVals((p) => ({ ...p, [k]: v }))}
            columns={3}
          />
        </div>
      ) : (
        <span className="field-hint">
          Esta sesión no está asociada a ninguna ficha de paciente.
        </span>
      )}

      <hr className="hairline" />

      <div>
        <span className="section-label">Datos de esta sesión</span>
        <span className="field-hint" style={{ display: 'block', margin: '4px 0 10px' }}>
          Los que cambian entre mediciones: peso, temperatura, humedad, comidas.
          El agua se totaliza sola con los eventos marcados.
        </span>
        <DynamicFields
          fields={sessionFields}
          values={sessionVals}
          onChange={(k, v) => setSessionVals((p) => ({ ...p, [k]: v }))}
          columns={3}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor="ed-notes">Notas de la sesión</label>
        <textarea
          id="ed-notes"
          className="input"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Particularidades de la medición, incidencias, observaciones…"
          style={{ resize: 'vertical', minHeight: 68, lineHeight: 1.5, fontFamily: 'inherit' }}
        />
      </div>

      {legacy && (
        <>
          <hr className="hairline" />
          <div>
            <span className="section-label">Datos heredados</span>
            <span className="field-hint" style={{ display: 'block', margin: '4px 0 10px' }}>
              Cargados con el formato anterior. Se pueden corregir, pero conviene
              pasarlos a los campos configurables.
            </span>
            <div className="dyn-grid" style={{ '--dyn-cols': 3 }}>
              {LEGACY_COLS.map(([k, label, tipo, unit]) => (
                <div className="field" key={k}>
                  <label className="field-label" htmlFor={`ed-${k}`}>
                    {label}{unit ? <span className="dyn-unit"> ({unit})</span> : null}
                  </label>
                  <input
                    id={`ed-${k}`}
                    className={`input ${tipo === 'number' ? 'numeric' : ''}`}
                    type={tipo === 'number' ? 'number' : 'text'}
                    step={tipo === 'number' ? 'any' : undefined}
                    value={editFields[k]}
                    onChange={set(k)}
                  />
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <hr className="hairline" />

      <div>
        <span className="section-label">Resumen de la medición</span>
        <span className="field-hint" style={{ display: 'block', margin: '4px 0 10px' }}>
          Se calculan al cerrar la sesión: corregirlos acá no altera las muestras registradas.
          {editada && ' Son los de la curva ORIGINAL: la versión editada tiene los suyos, que salen de la edición.'}
        </span>
        <div className="dyn-grid" style={{ '--dyn-cols': 4 }}>
          <div className="field">
            <label className="field-label" htmlFor="ed-iz">Z basal (Ω)</label>
            <input id="ed-iz" className="input numeric" type="number" step="0.01" value={editFields.initial_impedance} onChange={set('initial_impedance')} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ed-fz">Z final (Ω)</label>
            <input id="ed-fz" className="input numeric" type="number" step="0.01" value={editFields.final_impedance} onChange={set('final_impedance')} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ed-dur">Duración (mm:ss)</label>
            <input id="ed-dur" className="input numeric" type="text" value={editFields.elapsed_time_str} onChange={set('elapsed_time_str')} placeholder="00:00" />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ed-evts">Eventos totales</label>
            <input id="ed-evts" className="input numeric" type="number" value={editFields.total_events} onChange={set('total_events')} />
          </div>
        </div>
      </div>

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="submit" className="button button-primary" disabled={saving}>
          <Save size={14} />
          {saving ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </div>
    </form>
  );
}
