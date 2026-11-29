# MedSync — Backend (Laravel)

**Integrantes del equipo:** antes de actualizar una instalación existente, seguir [`../README_EQUIPO.md`](../README_EQUIPO.md). Las secciones de iteraciones antiguas de este archivo conservan contexto histórico y no reemplazan esa guía vigente.

Para configurar HTTPS, sesiones y CORS en un servidor, y respaldar o restaurar Core, bases Center y documentos privados, consultar [`docs/OPERACION_PRODUCCION.md`](docs/OPERACION_PRODUCCION.md).

Backend del proyecto **MedSync** (Duoc UC, Capstone). API REST hecha con **Laravel 13**, **PostgreSQL** y **Laravel Sanctum** (autenticación por sesión/cookies, no tokens), pensada para conectarse al frontend en `medsync_frontend` (React + Vite).

> Este README reemplaza al genérico de Laravel y a `docs/Base_datos_y_modelos.md`, que quedó desactualizado (esquema antiguo, sin timestamps, nombres de tabla en singular). Este documento describe **lo que realmente existe hoy** en el código.

> **Actualización multi-centro:** las secciones históricas que hablan de un centro fijo describen la Iteración 1. Login y registro reciben `center_slug`; Laravel valida el centro activo en Core y resuelve la conexión clínica desde `medical_centers.database_name`. El selector consulta `GET /api/public/centers`. El despliegue local actualmente puede tener solo Clínica Horizonte aprovisionada.

---

## 1. Antecedentes de la Iteración 1

Iteración 1 = **registro de cuenta + login**, funcionando de punta a punta (frontend → backend → Postgres), para un **solo centro médico fijo**: "Clínica Horizonte" (`slug: clinica-horizonte`).

⚠️ **Arquitectura de base de datos cambió a mitad de esta iteración** (trabajo de Roberto): ya no es una sola base de datos. Ahora hay **dos conexiones/bases separadas**:

- **`core`** (base `medsync_core`): datos globales, compartidos entre todos los centros — `users`, `medical_centers`, `medical_center_addresses`, `center_users`.
- **`center`** (base `medsync_clinica_horizonte` en esta iteración): datos propios de un centro médico — `patients`, `patient_addresses`, `professionals`, `health_insurances`.

Los modelos ahora están namespaced según a qué base pertenecen: `App\Models\Core\*` (`MedicalCenter`, `CenterUser`, `MedicalCenterAddress`) y `App\Models\Center\*` (`Patient`, `Professional`, `HealthInsurance`, `PatientAddress`). `App\Models\User` se mantiene sin namespace, vive en `core`. Ver `docs/Base_datos_y_modelos.md` (actualizado por Roberto) para el detalle completo del diseño.

Lo que ya funciona:

- Migraciones y modelos para `medical_centers`, `users`, `center_users`, `patients`, `health_insurances`, `professionals`, `medical_center_addresses`, `patient_addresses`, repartidos entre las dos bases.
- Registro de pacientes con validación de RUT chileno (módulo 11), teléfono chileno, previsión de salud, contraseña y consentimiento.
- Vinculación automática cuando recepción ya creó una ficha de paciente antes de que este cree su cuenta (mismo RUT **y** correo).
- Login / logout / usuario autenticado (`/api/v1/me`) vía **cookies de sesión de Sanctum** (no Bearer token).
- CORS y Sanctum configurados para el frontend real (`http://localhost:3000`).
- El frontend usa la API real para registro y login contextual. Otros módulos todavía conservan datos demo locales.
- Pacientes de recepción usa `GET/POST /api/v1/patients` y `GET/PATCH /api/v1/patients/{id}` sobre la base clínica resuelta. La ficha propia del paciente usa detalle y edición con autorización por `center_users.patient_id`. El listado conserva los campos usados por Reservas. RUT y correo se validan dentro del tenant; el correo de una ficha vinculada no se cambia desde este módulo para evitar desincronizar `core.users`.
- Tests automatizados (Pest) para registro y login.

⚠️ **Riesgo conocido, pendiente de decidir en equipo** (ver detalle en sección 11): al usar dos bases físicas separadas, una sola transacción de Laravel ya no puede cubrir una operación que escribe en ambas a la vez. Esto afecta el registro de pacientes.

Estado vigente: resultados médicos privados, precios, reportes, planes y suscripciones manuales ya están integrados. MedSync no procesa cobros bancarios; el estado de pago se informa manualmente. Ver `README_RESULTADOS_PRECIOS_REPORTES.md` y `README_SUSCRIPCIONES_Y_REVISION_FINAL.md` en la carpeta MedSync.

Especialidades globales, prestaciones, disponibilidad, reservas y agendas de recepción/profesional tienen API real. Las referencias a pendientes de esas áreas en secciones históricas describen el estado anterior del proyecto.

### Estado multi-centro implementado

El flujo clínico vigente es el siguiente:

1. El frontend abre `/centro/{slug}/ingresar` después de seleccionar un centro público.
2. `POST /api/login` recibe `email`, `password` y `center_slug`.
3. Laravel valida el slug en `core.medical_centers`, que el centro esté activo y que la cuenta tenga una fila activa en `core.center_users` para ese centro.
4. Si es válido, guarda solo `active_medical_center_id` en la sesión. El navegador nunca envía un nombre de base de datos.
5. En rutas clínicas, el middleware `ResolveCenterTenant` recupera ese id, vuelve a validar centro y membresía, y `TenantConnectionResolver` configura `database.connections.center.database` con `medical_centers.database_name`. Si la conexión cambia, ejecuta `DB::purge('center')` y `DB::reconnect('center')`.
6. Recién después se ejecutan los bindings de ruta y los controladores clínicos. Los controladores usan el `CenterUser` del `TenantContext`, no la primera membresía activa que encuentre el usuario.

La prioridad de middleware es `auth:sanctum → tenant.center → route-model binding → controlador`. Un centro desactivado o una membresía desactivada bloquea las rutas clínicas. `SUPER_ADMIN` se mantiene fuera de este flujo: utiliza `/plataforma/acceso`, no depende de un centro y no configura/consulta la base clínica.

Las pruebas de aislamiento usan dos archivos SQLite temporales distintos para demostrar que la misma ruta clínica consulta datos diferentes según el centro activo. No usan ni modifican `medsync_core` ni `medsync_clinica_horizonte`.

---

## 2. Requisitos previos

Cada integrante necesita instalado:

- PHP 8.3+ con extensiones `pdo_pgsql` y `pgsql` (la instalación local verificada usa PHP 8.4)
- Composer
- PostgreSQL (con un usuario y una base de datos creados)
- Node.js 20.19+ y npm (para `medsync_frontend`)
- Git

Verificar:

```bash
php -v
composer -V
node -v
git --version
```

---

## 3. Instalación del backend

```bash
git clone <URL_DEL_REPOSITORIO>
cd medsync_backend
composer install
```

Crear tu `.env` local (no se sube a Git):

```bash
# Windows PowerShell
Copy-Item .env.example .env

# Git Bash / Linux / Mac
cp .env.example .env
```

Editar en `.env` los datos de tu PostgreSQL local. **Importante:** ahora son dos bases de datos, no una — `DB_CONNECTION` debe ser `core` (no `pgsql`), y hacen falta las variables `DB_CORE_DATABASE` / `DB_CENTER_DATABASE`:

```env
DB_CONNECTION=core
DB_HOST=127.0.0.1
DB_PORT=5432
DB_DATABASE=medsync_core
DB_CORE_DATABASE=medsync_core
DB_CENTER_DATABASE=medsync_clinica_horizonte
DB_USERNAME=postgres
DB_PASSWORD=tu_password
```

`DB_CENTER_DATABASE` es un valor local inicial y de compatibilidad; no selecciona el tenant durante una solicitud autenticada. Para esas solicitudes, la única fuente de verdad es `core.medical_centers.database_name` después de validar la sesión y `center_users`.

Si vienes de una versión anterior del `.env` (con `DB_CONNECTION=pgsql` y `DB_DATABASE=medsync_bd`), **actualízalo a mano** — el `.env` no se sube a Git, así que `git pull` nunca lo toca por ti.

Crear las **dos bases de datos vacías** en Postgres antes de migrar (desde pgAdmin o `psql`):

```sql
CREATE DATABASE medsync_core;
CREATE DATABASE medsync_clinica_horizonte;
```

Generar la clave de la app y correr migraciones + seeders:

```bash
php artisan key:generate
php artisan migrate
php artisan db:seed
```

Un solo `php artisan migrate` llena las dos bases: cada migración especifica su propia conexión (`Schema::connection('core')` o `Schema::connection('center')`) y `app/Providers/AppServiceProvider.php` registra ambas carpetas (`database/migrations/core` y `database/migrations/center`) con `loadMigrationsFrom()`.

`db:seed` corre, en este orden, `SuperAdminSeeder` → `CoreMedicalCenterSeeder` → `PlanCatalogSeeder` → `CenterHealthInsuranceSeeder` → `MedSyncDemoSeeder` → `ReceptionistDemoSeeder` → `AppointmentsCatalogSeeder`, y crea automáticamente:

- Un usuario super administrador.
- El centro médico fijo "Clínica Horizonte".
- El catálogo de previsiones Fonasa / Isapre / Particular / Otra.
- Pacientes, profesionales, prestaciones y citas de demostración. El profesional de catálogo no obtiene acceso de usuario hasta que un ADMIN del centro lo habilite.
- Una cuenta de recepción de Clínica Horizonte: `recepcion@clinicahorizonte.cl` / `Password123`.

Para incorporar solamente la cuenta de recepción en una base existente, sin migrar ni eliminar datos, ejecutar:

```bash
php artisan db:seed --class=ReceptionistDemoSeeder
```

El seeder es idempotente: reutiliza el usuario por correo y su membresía por centro, actualiza el rol a `RECEPCIONISTA` y no crea duplicados.

Levantar el servidor:

```bash
php artisan serve
```

Por defecto queda en `http://localhost:8000`.

### Variables de entorno relevantes

| Variable | Para qué sirve | Valor esperado en desarrollo |
| --- | --- | --- |
| `DB_*` | Conexión a tu Postgres local | Ver arriba |
| `APP_URL` | URL pública del backend | `http://localhost:8000` |
| `SANCTUM_STATEFUL_DOMAINS` | Qué orígenes pueden autenticarse por cookie | Incluye el host y puerto del frontend; comparar con `.env.example` si cambia el origen. |
| `CORS_ALLOWED_ORIGINS` | Orígenes HTTP permitidos | Opcional en local; para otro dominio o puerto, indicar la URL exacta. En producción se usa `FRONTEND_URL` si se omite. |
| `SESSION_DOMAIN` | Dominio de la cookie de sesión | Déjala en blanco/null para desarrollo local (funciona entre `localhost:3000` y `localhost:8000`). |

---

## 4. Instalación del frontend

```bash
cd medsync_frontend
npm install
npm run dev
```

Queda disponible en `http://localhost:3000`. La variable `VITE_API_URL` (opcional, en `medsync_frontend/.env`) apunta al backend; si no existe, usa `http://localhost:8000` por defecto — no hace falta crearla si tu backend corre en ese puerto.

### Problemas comunes en Windows

- **`npm : No se puede cargar el archivo ... npm.ps1 porque la ejecución de scripts está deshabilitada`**: PowerShell bloquea scripts por defecto. Solución permanente (una sola vez, no requiere administrador):
  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
  ```
  o como alternativa rápida, usar `npm.cmd run dev` en vez de `npm run dev`.
- **`"vite" no se reconoce como un comando`**: faltó correr `npm install` antes de `npm run dev`.

---

## 5. Prueba histórica del registro de Iteración 1

Esta sección documenta el recorrido de la primera integración; para probar la versión vigente usar el acceso contextual y la guía `../README_EQUIPO.md`. No esperar notificaciones mock ni guardar registros paralelos en el navegador.

1. Con el backend (`php artisan serve`) y el frontend (`npm run dev`) corriendo, abre `http://localhost:3000/centro/clinica-horizonte/crear-cuenta`.
2. Llena el formulario y presiona "Crear mi cuenta".
3. Deberías ver **dos** notificaciones: la del mock local ("Cuenta creada...") y una segunda que confirma el guardado real: **"Guardado en la base de datos real (Laravel + Postgres)"**. Si en cambio aparece una notificación roja "Backend real: ...", revisa la sección de errores comunes (punto 8).

Para confirmar el dato en la base, cualquiera de estas tres opciones:

Ojo: como ahora son dos bases, `patients` vive en `medsync_clinica_horizonte` y `users`/`center_users` viven en `medsync_core`.

**a) Tinker (más rápido, no necesita nada adicional):**
```bash
php artisan tinker
```
```php
\App\Models\Center\Patient::latest()->first();
\App\Models\User::latest()->first();
\App\Models\Core\CenterUser::latest()->first();
```

**b) psql (una conexión por base):**
```bash
psql -U postgres -h 127.0.0.1 -d medsync_core
```
```sql
SELECT id, name, email FROM users ORDER BY id DESC LIMIT 5;
SELECT * FROM center_users ORDER BY id DESC LIMIT 5;
```
```bash
psql -U postgres -h 127.0.0.1 -d medsync_clinica_horizonte
```
```sql
SELECT id, first_name, last_name, rut, email FROM patients ORDER BY id DESC LIMIT 5;
```

**c) pgAdmin 4:** conectar a `localhost:5432` → expandir **ambas** bases (`medsync_core` y `medsync_clinica_horizonte`) → Schemas → public → Tables → clic derecho en la tabla que corresponda → View/Edit Data → All Rows.

---

## 6. Correr las pruebas automatizadas

Backend (Pest, corre contra una base SQLite en memoria, no toca tu Postgres):
```bash
php artisan test
```

Frontend:
```bash
npm run test    # pruebas unitarias/integración (Vitest)
npm run build   # compila TypeScript + bundle de producción
npm run lint    # análisis estático
```

---

## 7. Contrato real de la API (para Denise / frontend)

Esta sección conserva el contrato de la primera iteración. Para las rutas vigentes y sus respuestas, consultar `medsync_frontend/docs/api-contract.md` y `docs/MATRIZ_ACCESO_ROLES.md`.

Todas las peticiones deben ir con `credentials: 'include'`. Antes de `POST /api/login` o `POST /api/register`, el frontend debe pedir `GET /sanctum/csrf-cookie` y reenviar el valor de la cookie `XSRF-TOKEN` en el header `X-XSRF-TOKEN` (ya implementado en `src/services/http.ts`).

### `POST /api/register`

Antes del registro, `GET /api/public/centers` devuelve solo `id`, `name` y `slug` de centros activos. El registro exige `center_slug`; un slug desconocido o inactivo devuelve `422`. Laravel no acepta un nombre de base en el payload: obtiene `database_name` de Core y conecta el tenant antes de consultar `health_insurances` y `patients`.

```json
{
  "center_slug": "clinica-horizonte",
  "first_name": "Juan",
  "last_name": "Pérez",
  "rut": "12.345.678-5",
  "birth_date": "1990-05-10",
  "email": "juan@correo.cl",
  "phone": "+56 9 1234 5678",
  "health_insurance": "Fonasa",
  "medical_insurance": null,
  "address": null,
  "password": "Password123",
  "password_confirmation": "Password123",
  "consent": true
}
```

- `health_insurance` debe ser exactamente uno de: `Fonasa`, `Isapre`, `Particular`, `Otra`.
- `rut` acepta con o sin puntos/guión; se valida con módulo 11.
- `phone` acepta con o sin `+56`, espacios, guiones o paréntesis.
- Respuesta exitosa: `201` con `{ "data": { "id", "name", "email", "role": "PACIENTE", "medical_center", "patient", "professional" } }`.
- Errores de validación: `422` con el formato estándar de Laravel `{ "message": "...", "errors": { "campo": ["..."] } }`.

### `POST /api/login`
```json
{
  "email": "juan@correo.cl",
  "password": "Password123",
  "center_slug": "clinica-horizonte"
}
```
Respuesta: `200` con `{ "data": { ...mismo formato que register... } }`. Establece la cookie de sesión y el centro activo. El slug debe existir, estar activo y corresponder a una membresía activa del usuario; credenciales correctas en otro centro se rechazan. Un `SUPER_ADMIN` usa exclusivamente el endpoint visual `/plataforma/acceso` y no ingresa por este flujo clínico.

### `POST /api/logout`
Sin body. Requiere estar autenticado. Cierra la sesión.

### `GET /api/v1/me`
Requiere estar autenticado. Devuelve `{ "data": { ...mismo formato... } }` con el usuario actual.

---

## 8. Errores comunes

| Síntoma | Causa probable | Solución |
| --- | --- | --- |
| Toast "Backend real: No se pudo conectar..." | `php artisan serve` no está corriendo | Levantarlo en el puerto 8000 |
| Error 419 / CSRF token mismatch | Falta pedir `/sanctum/csrf-cookie` antes del POST | Ya está resuelto en `http.ts`; si vuelve a pasar, revisar que `credentials: 'include'` siga presente |
| Error CORS en la consola del navegador | El origen del frontend no está permitido | Configurar `CORS_ALLOWED_ORIGINS` en `.env` y ejecutar `php artisan optimize:clear` |
| "El centro médico no está configurado" | Falta el centro en Core o está inactivo | Revisar la base Core y sus seeders; ejecutar `db:seed` solo si se desea el dataset demo |
| "Previsión no reconocida" | Falta el catálogo de previsiones del centro | Revisar `CenterHealthInsuranceSeeder`; no sobrescribir una base existente sin respaldo |
| Error 500 crudo en vez de mensaje de validación | Dos registros llegaron casi simultáneamente con el mismo RUT/correo (choque con el índice único de Postgres) | Conocido, pendiente de pulir (ver sección 9) |
| `php artisan migrate` dice "Nothing to migrate" | Laravel solo revisa `database/migrations` en la raíz por defecto; con la base dividida, las migraciones están en `database/migrations/core` y `database/migrations/center` | Ya está resuelto en `app/Providers/AppServiceProvider.php` con `loadMigrationsFrom([...])`. Si vuelve a pasar, revisa que ese archivo no se haya pisado. |
| `SQLSTATE[42P01]: ... no existe la relación «medical_centers»` (o similar) al migrar | El `.env` sigue apuntando a la conexión/base vieja (`DB_CONNECTION=pgsql`, `DB_DATABASE=medsync_bd`) en vez de `core` + `medsync_core`/`medsync_clinica_horizonte`, o la caché de config quedó desactualizada | Revisar el bloque `DB_*` del `.env` (sección 3) y correr `php artisan config:clear` |
| `php artisan migrate:status` dice "Ran" en migraciones cuyas tablas no existen | Puede haber conexión equivocada o estado de migración inconsistente | Detener escrituras, respaldar las bases y revisar conexiones/tablas; no borrar bases con datos para corregirlo |
| Error de registro: "El RUT o el correo ya están asociados a otra ficha..." | Existe una ficha o cuenta vinculada en ese centro | Verificar RUT y correo en la base del centro y resolver la discrepancia con recepción; no borrar `localStorage` para intentar omitir la validación del servidor |

---

## 9. Evidencia y documentación de base de datos

La carpeta de evidencia está en `../../Base de datos/` y contiene diagramas, `README_BD.md` y respaldos SQL. Actualmente no contiene un archivo llamado `medsync_schema.sql`; no se debe tratar como una fuente o migración disponible. Los respaldos son referenciales y no se deben ejecutar sobre bases que ya tienen migraciones aplicadas.

El esquema vigente de PostgreSQL se crea y versiona mediante las migraciones de Laravel en `database/migrations/core/` y `database/migrations/center/`. Para el detalle de modelos y conexiones, consulta `docs/Base_datos_y_modelos.md` junto con este README.

---

## 10. Plan histórico de iteraciones

Las tareas de esta sección fueron propuestas antes de las integraciones actuales. Para ejecutar o actualizar el sistema, seguir `../README_EQUIPO.md` y consultar rutas, migraciones y pruebas vigentes.

Orden recomendado según `INDICACIONES_BACKEND.md` y `REQUERIMIENTOS_BD.md`, ajustado a lo que ya se avanzó:

### Iteración 2 — Roles y permisos
- Instalar `spatie/laravel-permission`, publicar sus migraciones.
- Seeder de roles: `ADMIN`, `RECEPCIONISTA`, `PROFESIONAL`, `PACIENTE` (por centro) y `SUPER_ADMIN` (global).
- Middlewares/policies que verifiquen rol + centro en cada request (no confiar en lo que muestra React).

### Iteración 3 — Catálogos y fichas del centro
- ✅ Migraciones para `professionals`, `specialties`, `services`, `professional_specialty` (Roberto).
- ✅ CRUD de `professionals` (`ProfessionalController`) y flujo de habilitación de acceso por correo (`ProfessionalAccessService`/`ProfessionalAccessController`, Roberto).
- Pendiente: CRUD real de `specialties`/`services` (hoy solo se leen — ver sección 13 — pero se administran con datos de seeder, no desde una pantalla de administración).
- Únicos compuestos por centro (RUT y correo de profesionales) — ya implementado para `professionals`.

### Iteración 4 — Agenda y disponibilidad
- ✅ `availabilities` (horarios recurrentes) y `appointments` (horas como `TIME`, no `DATE`) — migraciones de Roberto.
- ✅ Cálculo de disponibilidad real en servidor: `GET /api/v1/appointments/available-slots` (equivalente al `GET /api/v1/slots` propuesto originalmente).
- ✅ Reglas ya implementadas en `AppointmentService`: cancelar/reprogramar hasta 24h antes, sin solapamientos (revalidado dentro de la transacción), profesional↔especialidad, disponibilidad↔horario.
- ✅ `appointment_history` para trazabilidad de cambios (creación, reprogramación, cancelación).
- Pendiente: `ATENDIDA` solo desde la hora de inicio y `NO_SHOW` solo después de la hora de término (cambios de estado que hace recepción/profesional, no el paciente — no se construyó ese endpoint todavía).
- Pendiente: agenda general para recepción/profesional (`GET /api/v1/appointments` con todas las citas del centro, no solo `/my` del paciente autenticado).
- Pendiente: administración del catálogo (crear/editar especialidades, prestaciones y disponibilidad desde una pantalla, no desde el seeder).
- Detalle completo en sección 13.
- 2026_10_10_000001_add_description_to_professionals_table incorpora la columna opcional description a esa tabla.

### Iteración 5 — Resultados médicos
- `result_types` y `medical_results` (estados `DRAFT` / `PUBLISHED` / `VOIDED`).
- `medical_result_files` con almacenamiento privado (disco de Laravel, nunca base64/`data:` en producción).
- Solo el profesional responsable publica; el paciente solo ve sus propios resultados publicados.

### Iteración 6 — Multi-centro real y plataforma
- ✅ Resolver el centro por slug de login, sesión y middleware; la conexión clínica se selecciona dinámicamente desde `medical_centers.database_name`.
- ✅ `SUPER_ADMIN` separado del portal clínico y aislamiento probado entre dos bases SQLite temporales.
- Implementado: al crear un centro, la plataforma genera `database_name` en el servidor, crea la base PostgreSQL, aplica migraciones clínicas y el catálogo de previsiones, verifica tablas y solo entonces habilita el centro.
- Pendiente: exponer una API pública de centros para sustituir los mocks del directorio/selector frontend.

### Pendientes transversales (aplican en cualquier iteración)
- Actualizar `medsync_frontend/docs/api-contract.md` cada vez que cambie un endpoint (ver sección 7 de este documento).
- Feature tests de aislamiento entre centros, permisos por rol, y los que pide `INDICACIONES_BACKEND.md`.
- `audit_logs` si se necesita trazabilidad de cambios administrativos.
- Decidir antes de producción: comportamiento de suscripciones vencidas/suspendidas, alcance de recepción sobre resultados, formatos y tamaños definitivos de archivos clínicos.

---

## 11. Archivo histórico de la primera integración

Las secciones siguientes explican decisiones y código de la primera iteración, incluidos métodos mock que ya no son el flujo de acceso actual. No usarlas como instrucciones de instalación ni como estado vigente de módulos; seguir `../README_EQUIPO.md`.

Esta sección lista, archivo por archivo, todo lo que se modificó o se creó para dejar funcionando el registro y login reales. Sirve como changelog técnico para que ambos sepan exactamente qué cambió antes de tocar esos mismos archivos.

### Cambios más recientes — rama `feature/bd-por-centro`

Roberto rediseñó la base de datos para separar los datos "globales" (`core`) de los datos propios de cada centro médico (`center`, una base física por centro). Esto significó: mover los modelos a `App\Models\Core\*` / `App\Models\Center\*`, dividir `database/migrations/` en `migrations/core/` y `migrations/center/`, agregar `medical_center_addresses` y `patient_addresses` (antes la dirección era un solo campo de texto), quitar el campo `medical_center_id` de `patients` (ya no hace falta: la base entera ya es de ese centro), y agregar los seeders `SuperAdminSeeder`, `CoreMedicalCenterSeeder`, `CenterHealthInsuranceSeeder`, `DemoCenterUserSeeder`.

Sobre eso, se hicieron estos ajustes para dejar el registro/login funcionando de nuevo:

- **`app/Http/Controllers/Api/AuthController.php`** — seguía importando los modelos desde el namespace viejo (`App\Models\CenterUser`, `App\Models\HealthInsurance`, `App\Models\MedicalCenter`, `App\Models\Patient`), que ya no existen ahí; esto rompía `/api/register`, `/api/login` y `/api/v1/me` con "Class not found". Se corrigieron los `use` a `App\Models\Core\CenterUser`, `App\Models\Center\HealthInsurance`, `App\Models\Core\MedicalCenter`, `App\Models\Center\Patient`. Además, se quitó `medical_center_id` de la búsqueda de paciente duplicado y de `Patient::create(...)`, porque esa columna ya no existe en la tabla `patients` (sigue existiendo y usándose en `CenterUser`, que sí vive en `core` y sí necesita saber a qué centro pertenece cada usuario).
- **`app/Providers/AppServiceProvider.php`** — estaba vacío; Laravel no sabía que las migraciones ahora viven en subcarpetas (`migrations/core/`, `migrations/center/`) y por eso `php artisan migrate` no encontraba nada. Se agregó `loadMigrationsFrom([...])` en `boot()` registrando ambas rutas.
- **`.env`** (local de cada integrante, no se sube a Git) — necesita actualizarse a mano con `DB_CONNECTION=core`, `DB_CORE_DATABASE=medsync_core` y `DB_CENTER_DATABASE=medsync_clinica_horizonte` (ver sección 3). Si tu `.env` es de antes de esta rama, todavía va a tener `DB_CONNECTION=pgsql` y `DB_DATABASE=medsync_bd`, que ya no aplican.

⚠️ **Punto pendiente de conversar en equipo — transacción entre las dos bases:**

En `AuthController::register()`, el bloque `DB::transaction(function () { ... })` envuelve la creación del `User` (conexión `core`) y del `CenterUser` (conexión `core`), pero **no** la del `Patient`, que vive en la conexión `center` — es decir, en otra base de datos física. `DB::transaction()` sin especificar conexión usa la conexión por defecto (`core`) únicamente; no puede cubrir una escritura en `center` al mismo tiempo, porque son dos conexiones/transacciones de Postgres completamente independientes.

En la práctica, esto significa que si el registro falla **después** de crear el `Patient` pero **antes** de terminar de crear el `User` o el `CenterUser` (por ejemplo, por un error de validación tardío o una caída de conexión), el `Patient` ya creado en `center` **no se revierte**, y queda una ficha de paciente huérfana, sin usuario asociado.

No es un bug de sintaxis — es una limitación real de tener dos bases físicas separadas, y hay que decidir en equipo cómo manejarlo, por ejemplo: revertir el `Patient` manualmente en un `catch` si falla el resto (transacción compensatoria), aceptar el riesgo por ahora dado que Iteración 1 es de bajo volumen/uso académico, o buscar otro patrón. Por ahora se dejó **sin corregir**, documentado aquí para que se discuta antes de construir más funcionalidad sobre este mismo flujo (por ejemplo, en Iteración 3 al agregar el registro de profesionales, que tendrá el mismo problema).

### Base de datos y backend (cambios de la iteración anterior, registro/login inicial)

**Modelos corregidos** (tenían el diseño viejo: nombre de tabla en singular, campo `status` en vez de `is_active`, `$timestamps = false` aunque la migración sí trae timestamps):
- `app/Models/MedicalCenter.php` → tabla `medical_centers`, campo `is_active`, timestamps habilitados.
- `app/Models/User.php` → agregado `SoftDeletes`, `email_verified_at` como `datetime`, `is_active` en vez de `status`.
- `app/Models/Patient.php` → tabla `patients` (antes `patient`), agregado `SoftDeletes`, campos `medical_insurance`, `consent_at`, `consent_version`.
- `app/Models/CenterUser.php` → `is_active` en vez de `status`, timestamps habilitados.
- `app/Models/HealthInsurance.php` → tabla `health_insurances` (antes `health_insurance`, singular), `is_active`, timestamps.

**Migraciones nuevas:**
- `database/migrations/2026_09_06_230000_create_health_insurances_table.php` — catálogo de previsiones (Fonasa/Isapre/Particular/Otra), no existía antes. Necesaria porque el formulario de registro la pide como campo obligatorio.

**Seeders:**
- `database/seeders/MedicalCenterSeeder.php` (nuevo) — crea "Clínica Horizonte" con `firstOrCreate` por `slug`.
- `database/seeders/HealthInsuranceSeeder.php` (nuevo) — crea las 4 previsiones fijas.
- `database/seeders/DatabaseSeeder.php` — se agregó el `$this->call([...])` a los dos seeders anteriores.

**Reglas de validación:**
- `app/Rules/ValidRut.php` (nuevo) — valida RUT chileno con dígito verificador (módulo 11), sin depender de ningún paquete externo.

**Controlador y rutas:**
- `app/Http/Controllers/Api/AuthController.php` (nuevo) — `register`, `login`, `logout`, `me`. Usa autenticación por sesión/cookies (`Auth::attempt`, `session()->regenerate()`), no tokens Bearer.
- `routes/api.php` (nuevo) — no existía ningún archivo de rutas de API en el proyecto.

**Configuración:**
- `bootstrap/app.php` — se agregó `api: __DIR__.'/../routes/api.php'` al routing y `$middleware->statefulApi()` para que Sanctum maneje cookies/CSRF en rutas `/api/*`.
- `config/cors.php` — `allowed_origins` ahora incluye `http://localhost:3000` (antes tenía `localhost:5173`, puerto que el frontend real no usa) y `supports_credentials` pasó a `true` (obligatorio para que el navegador mande la cookie de sesión).

**Tests:**
- `tests/Pest.php` — se habilitó `RefreshDatabase` (estaba comentado; sin eso las pruebas no tenían tablas donde escribir).
- `tests/Feature/Auth/RegisterTest.php` y `tests/Feature/Auth/LoginTest.php` (nuevos) — registro exitoso, RUT inválido, correo duplicado en el mismo centro, login correcto/incorrecto, `/api/v1/me`, logout.

### Frontend

Se tocaron solo 3 archivos, sin modificar `src/state/clinic-store.tsx` (el proveedor mock que usa el resto de la app) para no interferir con el trabajo de Denise ahí ni con sus tests existentes:

- `src/services/http.ts` — le faltaba adjuntar el header `X-XSRF-TOKEN` (leído de la cookie `XSRF-TOKEN`) en cada request; sin eso Laravel rechaza todo con error 419. Se agregó esa lógica más una función `sanctum.register(payload)` para llamar a `POST /api/register`.
- `src/pages/register-page.tsx` — el flujo de registro sigue guardando en el mock exactamente igual que antes; **además**, solo cuando el centro es `clinica-horizonte`, llama a `sanctum.register(...)` con los datos del formulario para guardarlos también en el backend real. Si esa llamada falla, se muestra un toast de aviso pero no se interrumpe el flujo mock.
- `src/pages/login-page.tsx` — mismo criterio: al iniciar sesión en `clinica-horizonte`, además del login mock intenta silenciosamente `sanctum.login(...)` contra el backend real (falla esperable con las cuentas demo que no existen en Postgres, solo funciona con cuentas creadas vía `/crear-cuenta`).
- `src/components/app-layout.tsx` — el botón "Cerrar sesión" ahora también llama a `sanctum.logout()` contra el backend real (antes solo hacía el logout del mock; por eso no aparecía nada en la consola de `php artisan serve` al cerrar sesión).

Ningún test existente de frontend (`App.test.tsx`, `clinic-store.test.tsx`) ejecuta estos formularios, así que no deberían verse afectados — de todas formas, correr `npm run test` para confirmarlo.

---

## 12. Estructura del proyecto

```text
app/
  Http/Controllers/Api/   Controladores de la API (AuthController, ProfessionalController,
                          ProfessionalAccessController, AccountActivationController,
                          ServiceController, AppointmentController, ...)
  Services/
    Professionals/        ProfessionalAccessService (habilitación de acceso, Roberto)
    Appointments/          AppointmentService (reservas, disponibilidad, ver sección 13)
  Models/
    Core/                 Modelos de la base "core" (MedicalCenter, CenterUser, MedicalCenterAddress)
    Center/                Modelos de la base "center" (Patient, Professional, HealthInsurance,
                          PatientAddress, Specialty, ProfessionalSpecialty, Service,
                          Availability, Appointment, AppointmentHistory)
    User.php              Vive en "core", sin namespace
  Providers/
    AppServiceProvider.php  Registra las carpetas de migraciones de core/ y center/
  Rules/                  Reglas de validación propias (ValidRut)
database/
  migrations/
    core/                 Migraciones de la base "core" (medsync_core)
    center/                Migraciones de la base "center" (medsync_clinica_horizonte),
                          incluye specialties/services/professional_specialty/
                          availabilities/appointments/appointment_history
  seeders/                Datos iniciales (super admin, centro fijo, previsiones,
                          pacientes/profesionales demo, catálogo de reservas)
docs/
  Base_datos_y_modelos.md  Diseño detallado del modelo de datos core/center (Roberto)
routes/
  api.php                 Rutas de la API (/api/*)
tests/
  Feature/Auth/           Tests de registro, login, logout, me
```

## Observación Capstone: horarios y catálogo global (actualización 28-10-2026)

Esta sección resume las rutas y el estado implementado en la rama de integración. La migración de datos está preparada, pero requiere respaldo y ejecución en cada entorno.

### Horarios: conservar el contrato actual

`AvailabilityController`, `app/Models/Center/Availability.php` y `database/migrations/center/2026_09_25_174713_create_availabilities_table.php` ya implementan bloques recurrentes por profesional. `GET /api/v1/availabilities` devuelve un arreglo plano de `{ id, professional_id, weekday, start_time, end_time, is_active }` para el `ADMIN` del centro. `weekday` es ISO 1–7. `POST` crea y `PATCH /api/v1/availabilities/{availability}` actualiza con `professional_id`, `weekday`, `start_time`, `end_time`, `is_active`. React agrupa por `professional_id`; no cambiar la forma de la respuesta por motivos visuales. No existe `DELETE`; la pantalla usa `PATCH` con `is_active: false` para desactivar. Si se exige borrado físico, definir primero su regla de historial y sus efectos sobre reservas.

### Especialidades globales y selección por centro

El catálogo global vive en `core.specialties`; cada centro habilita su propio conjunto en `core.medical_center_specialties`. El administrador de plataforma gestiona nombres globales y el administrador del centro solo puede activar o desactivar su selección. Las prestaciones y asociaciones de profesionales guardan IDs Core en sus tablas Center; el backend valida el estado en ambos niveles y las reservas solo ofrecen las especialidades activas globalmente y en el centro.

Las rutas del catálogo Core están separadas de la lectura operacional de especialidades del centro:

| Ruta propuesta | Rol y operación |
| --- | --- |
| `GET /api/v1/platform/specialties` | `SUPER_ADMIN`: listar catálogo global, incluidos inactivos |
| `POST /api/v1/platform/specialties` | `SUPER_ADMIN`: crear `{ name, description }` |
| `PATCH /api/v1/platform/specialties/{id}` | `SUPER_ADMIN`: editar `name`, `description` o `is_active` |
| `GET /api/v1/center/specialties` | `ADMIN`: listar catálogo global y estado solo de su centro |
| `PUT /api/v1/center/specialties/{id}` | `ADMIN`: crear/actualizar su asociación con `{ is_active: boolean }` |

Respuesta global: `{ "data": [{ "id": 5, "name": "Cardiología", "description": null, "is_active": true }] }`. Respuesta de centro: la misma fila con `"center_is_active": null | true | false`; `null` significa sin asociación, `false` asociación desactivada. `PUT` devuelve `{ "data": <fila actualizada> }`; nunca recibe `medical_center_id` desde React. El centro se resuelve desde la membresía activa en Core. Spatie Permission ya está instalado con Teams por centro; ver `README_SPATIE_PERMISSION.md` y `docs/MATRIZ_ACCESO_ROLES.md`.

Las respuestas conservan `401` sin sesión, `403` con rol/centro incorrecto, `404` para ID inexistente y `422` para datos inválidos. El centro se resuelve desde la sesión y no desde un identificador enviado por React.

La migración `database/migrations/core/2026_10_28_000001_migrate_center_specialties_to_global_catalog.php` conserva las correspondencias antiguas en `core.medical_center_specialty_mappings`, actualiza los IDs de prestaciones y profesionales y elimina la tabla local al terminar cada centro. Consta como ejecutada en el entorno local verificado el 31-10-2026; cada integrante debe consultar `php artisan migrate:status` y respaldar sus bases antes de aplicarla. Las bases Center mantienen referencias lógicas a IDs Core porque PostgreSQL no admite esas claves foráneas entre bases.

El frontend ya elimina su usuario visible cuando una API responde `401` y envía al login contextual. Esta rama modificó backend, frontend, migraciones y documentación; no ejecutó migraciones ni cambió datos clínicos.

## Actualización 2026-10-31: centros y pacientes en otro centro

`SUPER_ADMIN` usa `GET/POST /api/v1/platform/centers`, `PATCH /api/v1/platform/centers/{center}` y `POST /api/v1/platform/centers/{center}/provision`. Core almacena plan, estado de suscripción, `provisioning_status` (`PENDING`, `READY`, `FAILED`) y `provisioned_at`. El navegador nunca define ni recibe `database_name`. La creación genera un nombre único, crea la base PostgreSQL y ejecuta solo las migraciones de `database/migrations/center` y `CenterHealthInsuranceSeeder`. Un fallo deja el centro inactivo y permite reintentar sobre el mismo registro. El usuario PostgreSQL de Core debe tener privilegio `CREATEDB`. No se copian pacientes, profesionales ni citas.

Si una cuenta global válida inicia sesión en un centro activo donde no tiene membresía, `POST /api/login` devuelve `409` con código `CENTER_ENROLLMENT_REQUIRED` y conserva una sesión limitada con el centro pendiente. `GET /api/v1/patient-enrollment` confirma ese contexto y `POST` crea la ficha clínica local y la membresía `PACIENTE` en Core tras consentimiento explícito. El correo se toma de la cuenta autenticada; RUT o correo previamente usados en el centro exigen verificación por recepción. La operación usa transacción clínica y compensación de la membresía si falla la confirmación entre bases. Repetir el POST no crea una segunda ficha. Una membresía inactiva o de otro rol no se convierte automáticamente.

Para actualizar un entorno existente: respaldar Core y bases clínicas, ejecutar `php artisan migrate --force` y verificar `php artisan test`. En un despliegue con varios centros deben migrarse también sus bases Center individualmente según el procedimiento operativo del equipo.

### Accesos de ADMIN y recepción (paso 3 incorporado)

`SUPER_ADMIN` gestiona ADMIN mediante `GET/POST /api/v1/platform/centers/{center}/administrators`, `PATCH .../{membership}` y `POST .../{membership}/resend-invitation`. Un ADMIN de centro gestiona RECEPCIONISTA con `GET/POST /api/v1/center/receptionists` y las mismas operaciones por membresía, resueltas bajo `tenant.center`. Una cuenta existente conserva contraseña; una nueva recibe por SMTP un token de activación válido 60 minutos. `invitation_pending` y `invitation_sent_at` quedan en Core. El envío fallido se informa y permite reintentar. Configurar `MAIL_*` y `FRONTEND_URL`; la plataforma no entra a datos clínicos.

### Cierre de permisos por rol (paso 4)

`GET /api/v1/center/permissions` muestra al ADMIN el catálogo fijo `CenterRolePermissionSync::ROLE_PERMISSIONS`. `SUPER_ADMIN` recibe `403` en rutas clínicas distintas de `/api/v1/me`. La plataforma puede listar personal con `GET /api/v1/platform/centers/{center}/staff` y cambiar una membresía existente entre ADMIN y RECEPCIONISTA con `PATCH .../staff/{membership}/role`; Spatie sincroniza el nuevo rol solo en ese equipo. PACIENTE y PROFESIONAL mantienen sus flujos propios. Una cuenta global puede tener roles distintos en centros distintos. Ver `docs/MATRIZ_ACCESO_ROLES.md` y sus pruebas HTTP. Si una cuenta sigue pendiente de activación al asignarla a otro centro, la nueva membresía también queda pendiente y recibe invitación.

## Pasos 5 y 6 · 31-10-2026
Resultados, precios y reportes (pasos 5 y 6): ver `README_RESULTADOS_PRECIOS_REPORTES.md` en la raíz MedSync. API de archivos privados, permisos por centro, vigencia de tarifas e indicadores estimados; aplicar la migración Core de permisos y respaldar almacenamiento local privado.

## Paso 7 y revisión final · 31-10-2026
Planes, suscripciones y pagos manuales se guardan en Core; plataforma y centro leen el mismo estado. No hay cobro integrado ni afirmación automática de «pago al día». La revisión integral y sus pendientes están en `README_SUSCRIPCIONES_Y_REVISION_FINAL.md` de la raíz MedSync.

## Revisión comercial y pública · 02-11-2026

Las migraciones Core `2026_11_02_000001` y `2026_11_02_000002` agregan `commercial_inquiries` y `medical_centers.public_description`. El formulario de `/planes` usa `POST /api/public/commercial-inquiries` con validación y límite de 5 solicitudes por minuto por cliente; `GET /api/v1/platform/commercial-inquiries` es exclusivo de `SUPER_ADMIN`. La solicitud se persiste en Core y no envía correo ni procesa pagos. No almacenar antecedentes clínicos en ese formulario.

La administración de centros acepta `public_description`, `address_line`, `commune` y `region`; la dirección se conserva en `medical_center_addresses`. `GET /api/public/centers` publica solo centros activos con estos campos, teléfono y especialidades activas seleccionadas. El nombre `database_name` sigue generado y validado en el servidor y nunca se publica.

`GET /api/v1/services` incorpora `current_price_clp`. `GET /api/v1/services/{service}/price?date=YYYY-MM-DD` devuelve `amount_clp` vigente en la fecha indicada, o `null` si no hay tarifa; requiere sesión y centro activo, y nunca concede permiso para administrar precios. El valor es informativo: reservar no implica pago. Respaldar Core y cada base Center antes de ejecutar `php artisan migrate --force`; no usar `migrate:fresh` en bases con datos.

## Aviso por correo al registrar un cobro · 28-11-2026

Cuando una prestación pasa a `CHARGED`, por cobro directo del profesional o confirmación de recepción, se registra un aviso único en `charge_email_notifications` de la base del centro. Una indicación `INDICATED` y un abono manual no generan este correo. El mensaje identifica el centro y el monto, sin datos clínicos, y aclara que el cobro no confirma un pago. Se envía al email válido de la ficha local del paciente. Si falta, el aviso queda `SKIPPED` para revisión. Un cargo anulado antes del envío tampoco genera correo.

Se reutiliza el correo de MedSync: configurar `MAIL_MAILER=smtp` (o `sendmail`), `MAIL_HOST`, puerto, credenciales si el servidor las exige y `MAIL_FROM_ADDRESS` en `.env`. No hay dependencia de Twilio ni tarifa por SMS. Para entrega fuera del sistema hace falta un servidor de correo operativo, que puede ser uno propio o el correo ya usado para invitaciones. `MAIL_MAILER=log` o `array` no entrega mensajes; en ese caso el aviso queda `PENDING`. La aplicación intenta enviar al terminar el cobro. Si el servidor de correo falla, el cobro sigue registrado y el aviso se reintenta hasta cinco veces. `SENT` significa que el servidor de correo aceptó el mensaje, no que el destinatario lo haya leído.

Respaldar Core y **cada** base Center, auditar sus historiales de migración y aplicar la nueva migración Center `2026_11_28_000001_create_charge_email_notifications` antes de habilitar la funcionalidad. Mantener `php artisan schedule:run` cada minuto en producción (o `php artisan schedule:work` en desarrollo) para los reintentos; también se pueden ejecutar manualmente con `php artisan medsync:send-charge-emails`. No ejecutar `migrate:fresh` sobre datos existentes. Las pruebas automatizadas simulan el envío de correo.
