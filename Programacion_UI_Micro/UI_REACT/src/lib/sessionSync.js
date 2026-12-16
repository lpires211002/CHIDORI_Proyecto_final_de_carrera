/**
 * Sesiones medidas offline (modo AP) → Supabase.
 *
 * La cola vive en IndexedDB (no en localStorage) para aguantar sesiones
 * largas de 4 h sin chocar el límite de ~5 MB. Se drena sola cuando vuelve
 * internet (ver components/usePendingSync.js). El CSV local sigue siendo el
 * respaldo durable independiente de todo esto.
 */

import { sincronizarPendientes, countSessions } from './patients';
import { esLocal } from './patientsCache';

const DB_NAME = 'chidori';
const STORE   = 'pendingSessions';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'localId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

function idbAll() {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror   = () => reject(req.error);
  }));
}

function idbPut(item) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  }));
}

function idbDelete(localId) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(localId);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  }));
}

/**
 * Id de una sesión, generado en la app antes de subirla.
 *
 * Es lo que hace seguro reintentar: si un guardado se corta a la mitad (la
 * sesión ya creada, las muestras no), el reintento encuentra ESA sesión y la
 * completa, en vez de dejarla vacía y crear otra. Se genera una vez por
 * medición y viaja con ella, también a la cola sin internet.
 */
export function nuevoIdSesion() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : ((r & 0x3) | 0x8)).toString(16);
  });
}

/**
 * Encola una sesión para subirla más tarde. Con `sessionId` la clave de la
 * cola es ese id: guardar dos veces la misma medición sin internet la pisa
 * en vez de encolarla dos veces (eran dos sesiones al subir).
 */
export async function queuePendingSession(payload) {
  const localId = payload.sessionId
    || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await idbPut({ localId, queuedAt: Date.now(), ...payload });
  return localId;
}

/** Cuántas sesiones quedan por subir. */
export async function countPendingSessions() {
  try { return (await idbAll()).length; } catch { return 0; }
}

/** Cuántas de las que esperan en la cola son de ese paciente. */
export async function countPendingSessionsFor(patientId) {
  if (!patientId) return 0;
  try {
    return (await idbAll()).filter((s) => s.patientPayload?.patient_id === patientId).length;
  } catch { return 0; }
}

/**
 * Sesiones de un paciente para el "sesión N": las de la nube (o el último
 * conteo guardado, sin internet) más las medidas offline que todavía no
 * subieron. Sin las de la cola, dos sesiones seguidas sin internet saldrían
 * con el mismo número.
 */
export async function contarSesionesPaciente(supabase, patientId) {
  const [nube, cola] = await Promise.all([
    countSessions(supabase, patientId),
    countPendingSessionsFor(patientId),
  ]);
  return nube + cola;
}

/* Guardados en curso, por id de sesión: si el guardado en vivo y la cola
 * intentan subir la misma medición a la vez, el segundo espera al primero en
 * vez de borrar e insertar en paralelo. */
const enCurso = new Map();

/**
 * Commit de UNA sesión a Supabase: sessions → measurements (en chunks) →
 * session_events. Lanza si algo falla (p.ej. sin internet). Reutilizado por
 * el guardado en vivo y por el re-sync de la cola.
 *
 * Con `payload.sessionId` es idempotente: si esa sesión ya existe (un intento
 * anterior la creó y se cortó, o subió y se perdió la respuesta), se borran
 * sus muestras y eventos y se vuelven a subir completos. Nunca quedan una
 * sesión vacía y su copia. Al final controla que en la base estén TODAS las
 * muestras; si no, lanza, y el reintento las completa.
 */
export async function commitSession(supabase, payload) {
  const sid = payload.sessionId;
  if (sid && enCurso.has(sid)) return enCurso.get(sid);
  const p = commitSessionUnaVez(supabase, payload).then(async (id) => {
    // Si esta medición también esperaba en la cola, ya no hace falta
    if (sid) { try { await idbDelete(sid); } catch { /* sin IndexedDB */ } }
    return id;
  });
  if (sid) {
    enCurso.set(sid, p);
    p.catch(() => {}).finally(() => enCurso.delete(sid));
  }
  return p;
}

async function commitSessionUnaVez(supabase, payload) {
  const { userId, patientPayload, stats, measurements, events, calibration, sessionId } = payload;

  const sessionRow = {
    user_id:           userId,
    ...patientPayload,
    initial_impedance: stats.initialZ,
    final_impedance:   stats.finalZ,
    elapsed_time_str:  stats.elapsedStr,
    total_events:      stats.eventCount,
    // Constantes que reporto el equipo. El trigger de la base las usa para
    // etiquetar la sesion con la calibracion que de verdad la midio.
    k_cal_firmware:      calibration?.kcal ?? null,
    v_detector_firmware: calibration?.vdet ?? null,
  };

  // ¿Un intento anterior ya creó esta sesión?
  let existente = false;
  if (sessionId) {
    const { data: ya, error: qErr } = await supabase
      .from('sessions').select('id').eq('id', sessionId).maybeSingle();
    if (qErr) throw qErr;
    existente = Boolean(ya);
  }

  if (existente) {
    // Se completa la MISMA sesión: datos al día, muestras y eventos de cero
    const { user_id: _u, k_cal_firmware: _k, v_detector_firmware: _v, ...cambios } = sessionRow;   // eslint-disable-line no-unused-vars
    const { error: uErr } = await supabase.from('sessions').update(cambios).eq('id', sessionId);
    if (uErr) throw uErr;
    const { error: dmErr } = await supabase.from('measurements').delete().eq('session_id', sessionId);
    if (dmErr) throw dmErr;
    const { error: deErr } = await supabase.from('session_events').delete().eq('session_id', sessionId);
    if (deErr) throw deErr;
    await subirMuestrasYEventos(supabase, sessionId, measurements, events);
    return sessionId;
  }

  if (sessionId) sessionRow.id = sessionId;
  let { data: newSession, error: sErr } = await supabase
    .from('sessions').insert(sessionRow).select().single();

  // Fallback: si la base todavía no corrió el SQL del protocolo, esas columnas
  // no existen y el insert falla. Reintentamos sin ellas antes que perder la
  // sesión entera (las muestras son irrepetibles). Ver la guía de medición.
  const COLS_PROTOCOLO = ['notes', 'patient_id', 'session_data', 'session_number',
                          'k_cal_firmware', 'v_detector_firmware'];
  if (sErr && COLS_PROTOCOLO.some((c) => new RegExp(`\\b${c}\\b`, 'i').test(sErr.message || ''))) {
    const legacy = { ...sessionRow };
    COLS_PROTOCOLO.forEach((c) => delete legacy[c]);
    ({ data: newSession, error: sErr } = await supabase
      .from('sessions').insert(legacy).select().single());
  }
  if (sErr) throw sErr;

  const sId = newSession.id;
  await subirMuestrasYEventos(supabase, sId, measurements, events);
  return sId;
}

async function subirMuestrasYEventos(supabase, sId, measurements, events) {
  const CHUNK = 500;
  // Fallback: si la base todavia no corrio el PASO 4 de sql/calibracion.sql,
  // la columna voltage_v no existe y el insert falla. Preferimos guardar la
  // sesion sin el crudo antes que perderla: las muestras son irrepetibles.
  let dropVoltage = false;
  for (let i = 0; i < measurements.length; i += CHUNK) {
    const build = () => measurements.slice(i, i + CHUNK).map((m) => {
      const row = { ...m, session_id: sId };
      if (dropVoltage) delete row.voltage_v;
      return row;
    });
    let { error: mErr } = await supabase.from('measurements').insert(build());
    if (mErr && /voltage_v/i.test(mErr.message || '')) {
      dropVoltage = true;
      ({ error: mErr } = await supabase.from('measurements').insert(build()));
    }
    if (mErr) throw mErr;
  }

  if (events && events.length > 0) {
    const evRows = events.map((e) => ({
      session_id:       sId,
      event_number:     e.id,
      elapsed_time:     e.time,
      impedance:        e.value,
      impedance_change: e.change,
      kind:             e.kind || 'mark',   // mark|disconnect|reconnect|gap|water|void
      amount_ml:        e.amount ?? null,    // ingesta / micción
    }));
    let { error: eErr } = await supabase.from('session_events').insert(evRows);

    // Fallback: si la columna `kind` todavía no existe en la tabla, reintentamos
    // sin ese campo. Preferimos guardar el evento (perdiendo el tipo) antes que
    // perder la sesión entera. Ver ALTER TABLE en COMO_MEDIR_CHIDORI.md.
    if (eErr && /(kind|amount_ml)/i.test(eErr.message || '')) {
      const legacy = evRows.map(({ kind, amount_ml, ...rest }) => rest);   // eslint-disable-line no-unused-vars
      ({ error: eErr } = await supabase.from('session_events').insert(legacy));
    }
    if (eErr) throw eErr;
  }

  // Control final: en la base tienen que estar todas las muestras
  const { count, error: cErr } = await supabase
    .from('measurements').select('id', { count: 'exact', head: true }).eq('session_id', sId);
  if (!cErr && count != null && count !== measurements.length) {
    throw new Error(`Subieron ${count} de ${measurements.length} muestras`);
  }
}

/**
 * Intenta subir TODAS las pendientes. Borra de la cola las que suben OK.
 * Si una falla (sin internet), corta y deja el resto para el próximo intento.
 * Devuelve { synced, remaining }.
 */
let flushing = false;

export async function flushPendingSessions(supabase) {
  if (!supabase) return { synced: 0, remaining: 0 };
  // Candado: evita que un flush automático y uno manual corran a la vez y
  // commiteen la misma sesión dos veces (duplicado).
  if (flushing) return { synced: 0, remaining: await countPendingSessions() };
  flushing = true;
  try {
    // Primero los pacientes creados offline: una sesión encolada puede apuntar
    // a un id `local:...` que todavía no existe en la base. Si se commiteara
    // así, el insert fallaría por la foreign key y la sesión quedaría trabada
    // para siempre en la cola.
    let mapaPacientes = {};
    try { mapaPacientes = await sincronizarPendientes(supabase); } catch { /* sin internet */ }

    let list;
    try { list = await idbAll(); } catch { return { synced: 0, remaining: 0 }; }

    let synced = 0;
    for (const item of list) {
      try {
        // Sesiones encoladas por versiones anteriores, sin id propio: se les
        // da uno y se guarda, así sus reintentos también completan la misma.
        let conId = item;
        if (!item.sessionId) {
          conId = { ...item, sessionId: nuevoIdSesion() };
          try { await idbPut(conId); } catch { /* se reintenta igual */ }
        }
        const pid = conId.patientPayload?.patient_id;
        const arreglado = esLocal(pid)
          ? { ...conId, patientPayload: { ...conId.patientPayload, patient_id: mapaPacientes[pid] ?? null } }
          : conId;

        // El paciente local todavía no subió: se deja la sesión para el
        // próximo intento en vez de guardarla sin atribuir.
        if (esLocal(pid) && !mapaPacientes[pid]) continue;

        await commitSession(supabase, arreglado);
        await idbDelete(item.localId);
        synced += 1;
      } catch {
        break; // probablemente no hay internet; reintentamos después
      }
    }
    let remaining = 0;
    try { remaining = (await idbAll()).length; } catch { remaining = 0; }
    return { synced, remaining };
  } finally {
    flushing = false;
  }
}
