# Chidori v1.11.0 · Descargas completas, guardado a prueba de cortes y código por mail

Incluye todo lo de la 1.10.0 (edición de sesiones), que no llegó a publicarse.

---

## Las descargas ya no salen vacías

Desde el panel, PDF, CSV y TXT se podían tocar mientras la sesión todavía se
estaba descargando de la base, o después de que esa descarga fallara. Salía un
archivo con el encabezado y ninguna muestra.

- **Los botones se habilitan solo con la sesión entera cargada.** Mientras
  carga, el botón dice cuánto va ("Cargando muestras · 9.000 de 15.007…").
- **Se controla que llegue todo:** la app pregunta a la base cuántas muestras
  tiene la sesión y compara. Si falta alguna, no muestra ni descarga nada.
- **Un tropiezo de la red no corta la descarga:** cada tramo de 1.000 muestras
  se reintenta solo. Si igual falla, aparece el aviso con **Reintentar**.
- Ningún export (tampoco el de la sesión en vivo) genera un archivo sin
  muestras: avisa en vez de bajarlo.

## El guardado no deja sesiones vacías ni duplicadas

Al guardar, la app sube la sesión y después las muestras. Si Supabase o la red
fallaban en el medio, quedaba una sesión vacía en la base y la cola sin
internet la volvía a subir como sesión nueva: una vacía y una copia.

- Cada medición tiene su propio identificador desde el primer intento de
  guardado. Cualquier reintento —en vivo, desde la cola o tras recuperar una
  sesión después de un cierre inesperado— **completa esa misma sesión**.
- Al terminar, la app controla que en la base estén **todas** las muestras; si
  no, lo reintenta.
- Guardar dos veces la misma medición sin internet ya no la encola dos veces.

## Entrar con un código por mail y recuperar la contraseña

En la pantalla de inicio, debajo de **Ingresar**:

- **Entrar con un código por mail:** se pone el mail, llega un código de 6
  dígitos y con eso se entra. Solo para cuentas que ya existen.
- **Me olvidé la contraseña:** llega un código, se verifica y se elige una
  contraseña nueva antes de entrar.
- **El admin pone contraseñas:** en Panel → Cuentas de clínicos, botón
  **Contraseña** en cada cuenta (con "Generar una"). Sirve también para las
  cuentas de usuario (`@chidori.local`), que no tienen mail.

Los errores de inicio de sesión ahora se leen en castellano. Cuando Supabase
no responde ya no aparece `Unexpected token '<'…`, sino "Supabase no está
respondiendo (o no hay internet)".

---

## Antes de usar esta versión

### 1. SQL

`sql/cuentas_contrasenas.sql` en Supabase → SQL Editor, una vez. Es lo que usa
el botón **Contraseña** del panel.

### 2. Plantillas de mail (para el código)

Supabase → **Authentication → Emails** (o Email Templates):

**Magic link** · asunto `Tu código para entrar a Chidori`

```html
<h2>Código para entrar a Chidori</h2>
<p>Tu código es:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
<p>Vence en 1 hora. Si no lo pediste, ignorá este mail.</p>
```

**Reset password** · asunto `Recuperar tu contraseña de Chidori`

```html
<h2>Recuperar la contraseña de Chidori</h2>
<p>Escribí este código en la app y elegí una contraseña nueva:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
<p>Vence en 1 hora. Si no lo pediste, ignorá este mail.</p>
```

### 3. Quién recibe los mails (por ahora)

Con el envío de mails que trae Supabase de fábrica, los mails **solo llegan a
los miembros del equipo del proyecto en Supabase** y como mucho **2 por hora**
en total. Para que les llegue a todos los clínicos hay que configurar un SMTP
propio (Authentication → Emails → SMTP Settings). Mientras tanto, si un
clínico pide un código la app le explica que todavía no puede recibirlo; el
admin le pone una contraseña desde el panel.

---

## Instalación en Mac

La app está firmada **ad-hoc**, no notarizada. Arrastrala a Aplicaciones y
corré una sola vez:

```bash
xattr -cr /Applications/Chidori.app
codesign --force --deep --sign - /Applications/Chidori.app
```

Al abrirla por primera vez, macOS pregunta si Chidori puede **encontrar
dispositivos en la red local**: hay que darle **Permitir**, o la app no llega
al equipo.
