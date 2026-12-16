-- ═══════════════════════════════════════════════════════════════════════
--  CHIDORI · El admin le pone una contraseña nueva a una cuenta (app 1.11.0)
--
--  Correr UNA vez en Supabase → SQL Editor → Run. Se puede volver a correr.
--
--  Agrega la función admin_set_password(cuenta, contraseña), que usa el
--  botón "Contraseña" de la pestaña Cuentas del panel. Sirve para cualquier
--  cuenta, también las de usuario (@chidori.local), que no tienen un mail
--  donde recibir el código de recuperación.
--
--  · Solo la puede usar un superadmin: para cualquier otro, error.
--  · La contraseña se guarda con bcrypt, igual que la guarda Supabase.
--  · No toca nada más: ni el mail, ni el rol, ni las sesiones medidas.
--  · Si esa cuenta ya tiene la app abierta en alguna compu, sigue adentro:
--    la contraseña nueva vale desde el próximo ingreso.
--
--  DESHACER:  drop function if exists public.admin_set_password(uuid, text);
-- ═══════════════════════════════════════════════════════════════════════

begin;

-- ─── 0 · PRECONDICIONES ────────────────────────────────────────────────
do $$
begin
  if to_regprocedure('public.is_admin()') is null then
    raise exception 'Falta public.is_admin() (ver sql/esquema_base.sql).';
  end if;
  if to_regprocedure('extensions.crypt(text,text)') is null
     or to_regprocedure('extensions.gen_salt(text,integer)') is null then
    raise exception 'Falta la extension pgcrypto en el esquema extensions (Database -> Extensions -> pgcrypto).';
  end if;
  -- La funcion corre con los permisos de quien corre este script (postgres)
  if not has_table_privilege('auth.users', 'UPDATE') then
    raise exception 'Este usuario de la base no puede modificar auth.users: no se instalo nada.';
  end if;
end $$;


-- ─── 1 · FUNCIÓN ───────────────────────────────────────────────────────
create or replace function public.admin_set_password(p_user uuid, p_password text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_admin() then
    raise exception 'Solo un administrador puede cambiar contraseñas de otras cuentas.' using errcode = '42501';
  end if;
  if p_password is null or length(p_password) < 6 then
    raise exception 'La contraseña tiene que tener al menos 6 caracteres.' using errcode = '22023';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = p_user;
  if not found then
    raise exception 'No existe esa cuenta.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

comment on function public.admin_set_password(uuid, text) is
  'Panel admin -> Cuentas -> Contrasena. Solo superadmin. Guarda bcrypt (cost 10) en auth.users, igual que Supabase Auth.';

commit;
