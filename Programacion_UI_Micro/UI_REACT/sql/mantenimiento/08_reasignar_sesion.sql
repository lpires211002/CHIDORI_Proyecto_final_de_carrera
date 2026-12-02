-- ═══════════════════════════════════════════════════════════════════════
--  CHIDORI · Mantenimiento · PASO 8 · Pasar una sesión a otro paciente
--
--  Caso (02/12/2026): la sesión del 06/08/2026 quedó guardada como
--  P-001 · sesión 1, pero es de P-003.
--
--  Qué hace:
--    1. Controla que la sesión exista y siga siendo de P-001, y que P-003
--       exista. Si algo no coincide, corta sin tocar nada.
--    2. La pasa a P-003 con el próximo número libre de P-003 (hoy, el 8).
--       No puede conservar el 1: P-003 ya tiene una sesión 1 y el índice
--       único (paciente, número) lo rechaza. El trigger numera solo al
--       insertar, así que el número hay que ponerlo acá.
--
--  · Toca una sola fila de `sessions` (patient_id y session_number).
--    Mediciones, eventos, ediciones, revisión y comentarios cuelgan del id
--    de la sesión: no cambian.
--  · No borra al paciente P-001 (queda sin sesiones).
--  · Va en una transacción. Si ya se corrió, avisa y no hace nada.
--  · Para dejarla sin número, como las del 26/07 y el 23/10, cambiar la
--    línea marcada con ← por:   session_number = null
-- ═══════════════════════════════════════════════════════════════════════

begin;

do $$
declare
  v_sesion  uuid := 'dedda0d1-a155-4414-b714-fa066815543b';
  v_origen  uuid;
  v_destino uuid;
  v_actual  uuid;
  v_nro     int;
begin
  select id into v_origen  from public.patients where code = 'P-001';
  select id into v_destino from public.patients where code = 'P-003';
  if v_destino is null then
    raise exception 'No existe el paciente P-003: no se aplicó nada.';
  end if;

  select patient_id into v_actual from public.sessions where id = v_sesion;
  if not found then
    raise exception 'No existe la sesión %: no se aplicó nada.', v_sesion;
  end if;
  if v_actual = v_destino then
    raise notice 'La sesión ya es de P-003: no hay nada que hacer.';
    return;
  end if;
  if v_actual is distinct from v_origen then
    raise exception 'La sesión ya no es de P-001 (cambió desde que se escribió esto): no se aplicó nada.';
  end if;

  select coalesce(max(session_number), 0) + 1 into v_nro
    from public.sessions where patient_id = v_destino;

  update public.sessions
     set patient_id     = v_destino,
         session_number = v_nro            -- ←
   where id = v_sesion;

  raise notice 'Listo: la sesión del 06/08 ahora es P-003 · sesión %.', v_nro;
end $$;

-- control: cómo quedaron P-001 y P-003
select p.code, s.session_number, s.created_at, s.id
  from public.sessions s
  join public.patients p on p.id = s.patient_id
 where p.code in ('P-001', 'P-003')
 order by p.code, s.created_at;

commit;
