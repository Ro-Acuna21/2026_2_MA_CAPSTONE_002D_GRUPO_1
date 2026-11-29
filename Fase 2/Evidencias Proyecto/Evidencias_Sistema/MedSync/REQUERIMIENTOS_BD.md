# Requerimientos de base de datos — MedSync

Este documento define el modelo objetivo para PostgreSQL y Laravel. Debe contrastarse con la documentación, los diagramas y los respaldos ubicados en `../Base de datos`; estos materiales no sustituyen las migraciones vigentes. No usar datos clínicos reales en desarrollo.

## Reglas transversales

- Usar `id` como UUID o `bigint` de Laravel de forma consistente en todas las tablas, además de `created_at` y `updated_at`.
- Todas las tablas clínicas y administrativas del centro llevan `medical_center_id`; las consultas deben filtrarlo siempre.
- Correo y RUT no son únicos globalmente: deben ser únicos dentro de un centro. La misma persona puede atenderse en dos centros sin que uno conozca al otro.
- Usar `deleted_at` cuando se necesite conservar historial. No borrar citas, resultados ni auditoría físicamente.
- Los valores enumerados se implementan como `CHECK` de PostgreSQL o enums validados por Laravel.

## Tablas de plataforma

| Tabla | Atributos requeridos | Claves y reglas |
| --- | --- | --- |
| `medical_centers` | `id`, `name`, `slug`, `database_name`, `rut`, `address`, `phone`, `email`, `plan`, `subscription_status`, `subscription_ends_at`, `is_active`, timestamps | `slug` único; `database_name` identifica la base clínica física y solo puede ser administrada desde Core; `rut` único para el centro. `plan`: `STARTER` o `PRO`. `subscription_status`: `TRIAL`, `ACTIVE`, `EXPIRED`, `SUSPENDED`. |
| `users` | `id`, `name`, `email`, `password`, `email_verified_at`, `is_active`, `remember_token`, timestamps, `deleted_at` | El correo no debe tener un índice único global si una cuenta se repite en distintos centros. La contraseña se almacena solo con hash de Laravel. |
| `center_users` | `id`, `medical_center_id`, `user_id`, `role`, `patient_id` opcional, `professional_id` opcional, `is_active`, timestamps | Único compuesto `(medical_center_id, user_id)`. `role`: `ADMIN`, `RECEPCIONISTA`, `PROFESIONAL` o `PACIENTE`. El superadministrador es global mediante Spatie y no necesita pertenecer a un centro. |
| `plans` opcional | `id`, `name`, `code`, `description`, `is_active`, timestamps | Permite sustituir el enum de plan si se administrarán planes desde plataforma. |
| `subscriptions` opcional | `id`, `medical_center_id`, `plan_id`, `status`, `started_at`, `ends_at`, `notes`, timestamps | Mantiene historial de cambios; el estado actual puede derivarse desde el último registro. |

## Resolución de tenant y conexión clínica

`core.medical_centers` es la fuente de verdad para resolver la base clínica. Después de autenticar con Sanctum, Laravel recupera `active_medical_center_id` de la sesión, valida que el centro y su fila en `core.center_users` estén activos y recién entonces obtiene `medical_centers.database_name`.

El middleware clínico configura `database.connections.center.database`, ejecuta `DB::purge('center')` y `DB::reconnect('center')` cuando cambia de tenant. Nunca se acepta un nombre de base desde URL, headers ni payload. Las rutas clínicas usan esta conexión antes del route-model binding; las rutas públicas no abren una base clínica y `SUPER_ADMIN` no resuelve tenant.

El registro público es la excepción pública que necesita escribir una ficha clínica: recibe solo `center_slug`, consulta en Core un centro activo y reutiliza `TenantConnectionResolver` antes de acceder a `health_insurances` o `patients`. No requiere una migración nueva. Sigue pendiente la decisión de producto sobre correos compartidos entre centros: el esquema actual de `core.users` exige correo globalmente único, aunque el modelo objetivo descrito arriba propone otra política.

`DB_CENTER_DATABASE` no es el mecanismo de selección por petición: puede existir como valor local de arranque, pero no autoriza ni determina el tenant autenticado. El alta desde plataforma ya crea una base clínica nueva y aplica sus migraciones automáticamente.

## Catálogos y personas del centro

| Tabla | Atributos requeridos | Claves y reglas |
| --- | --- | --- |
| `health_insurances` | `id`, `name`, `type`, `is_active`, timestamps | Catálogo global o por centro. `type`: `FONASA`, `ISAPRE`, `PARTICULAR`, `OTHER`. |
| `patients` | `id`, `medical_center_id`, `user_id` opcional, `first_name`, `last_name`, `rut`, `birth_date`, `email`, `phone`, `address` opcional, `health_insurance_id` opcional, `medical_insurance` opcional, `consent_at`, `consent_version`, `is_active`, timestamps, `deleted_at` | Únicos compuestos `(medical_center_id, rut)` y `(medical_center_id, email)`. `user_id` se completa al registrar o vincular una cuenta. Crear ficha no crea obligatoriamente un usuario. |
| `professionals` | `id`, `medical_center_id`, `user_id` opcional, `first_name`, `last_name`, `rut`, `email`, `phone`, `description` opcional, `is_active`, timestamps, `deleted_at` | Únicos compuestos por centro para RUT y correo. El usuario se vincula al habilitar acceso profesional. |
| `specialties` | `id`, `medical_center_id`, `name`, `description` opcional, `is_active`, timestamps | Único compuesto `(medical_center_id, name)`. |
| `professional_specialty` | `professional_id`, `specialty_id`, timestamps | Clave única compuesta; ambas relaciones deben corresponder al mismo centro. |
| `services` | `id`, `medical_center_id`, `specialty_id`, `name`, `duration_minutes`, `is_active`, timestamps | Duración positiva y especialidad del mismo centro. Una prestación no es un tipo de resultado. |

## Agenda y atención

| Tabla | Atributos requeridos | Claves y reglas |
| --- | --- | --- |
| `availabilities` | `id`, `medical_center_id`, `professional_id`, `weekday`, `start_time`, `end_time`, `is_active`, timestamps | `weekday` entre 1 y 7; `start_time < end_time`; profesional del mismo centro. |
| `appointments` | `id`, `medical_center_id`, `patient_id`, `professional_id`, `specialty_id`, `service_id`, `appointment_date`, `start_time`, `end_time`, `status`, `source`, `note` opcional, `overbook`, `created_by`, timestamps, `deleted_at` | Horas deben ser `TIME`, no `DATE`. `status`: `PENDIENTE`, `CONFIRMADA`, `ATENDIDA`, `CANCELADA`, `NO_SHOW`; `source`: `WEB`, `RECEPCION`, `DEMO`. Validar que paciente, profesional, especialidad y prestación pertenezcan al centro. |
| `appointment_history` | `id`, `appointment_id`, `actor_user_id`, `event_type`, `previous_status` opcional, `new_status` opcional, `old_date` opcional, `old_start_time` opcional, `new_date` opcional, `new_start_time` opcional, `old_professional_id` opcional, `new_professional_id` opcional, `reason` opcional, `created_at` | Inmutable. `event_type`: `CREACION`, `CAMBIO_ESTADO`, `REPROGRAMACION`, `REASIGNACION`, `CANCELACION`. |

## Informes y resultados médicos

| Tabla | Atributos requeridos | Claves y reglas |
| --- | --- | --- |
| `result_types` | `id`, `medical_center_id`, `name`, `description` opcional, `is_active`, timestamps | Único compuesto `(medical_center_id, name)`. Ejemplos: informe ADOS, biopsia, informe de atención. |
| `medical_results` | `id`, `medical_center_id`, `patient_id`, `professional_id`, `result_type_id`, `appointment_id` opcional, `performed_at`, `status`, `published_at` opcional, `created_by`, `published_by` opcional, `voided_at` opcional, `voided_by` opcional, `void_reason` opcional, timestamps, `deleted_at` | `status`: `DRAFT`, `PUBLISHED` o `VOIDED`. El profesional responsable publica; el paciente solo puede leer sus propios registros publicados. |
| `medical_result_files` | `id`, `medical_result_id`, `disk`, `storage_path`, `original_filename`, `mime_type`, `size_bytes`, `checksum` opcional, `uploaded_by`, timestamps | Archivos privados; no guardar base64 ni contenido binario en la tabla. Validar PDF, PNG, JPEG o TXT y el tamaño acordado. |

## Spatie Permission y auditoría

Spatie crea `roles`, `permissions`, `model_has_roles`, `model_has_permissions` y `role_has_permissions`. Definir los roles globales `SUPER_ADMIN` y los roles por centro `ADMIN`, `RECEPCIONISTA`, `PROFESIONAL`, `PACIENTE`. Si se requiere registrar cambios fuera de citas, agregar `audit_logs` con `id`, `medical_center_id` opcional, `actor_user_id`, `action`, `auditable_type`, `auditable_id`, `before` JSONB opcional, `after` JSONB opcional, `ip_address` opcional y `created_at`.

## Índices mínimos

- `medical_centers(slug)` y `medical_centers(is_active, subscription_status)`.
- `center_users(medical_center_id, user_id)` único y `center_users(medical_center_id, role)`.
- `patients(medical_center_id, rut)` y `patients(medical_center_id, email)` únicos.
- `professionals(medical_center_id, rut)` y `professionals(medical_center_id, email)` únicos.
- `appointments(medical_center_id, appointment_date, professional_id, start_time)` para agenda y detección de solapamientos.
- `medical_results(medical_center_id, patient_id, status, performed_at)` y `medical_result_files(medical_result_id)`.

La base de datos debe añadir una restricción o validación transaccional que impida reservas solapadas para un profesional, excepto cuando `overbook` haya sido autorizado explícitamente.

## Comercial y finanzas de centros

| Tabla | Atributos requeridos | Claves y reglas |
| --- | --- | --- |
| `plans` | `id`, `name`, `monthly_price_clp`, `professional_limit` opcional, `user_limit` opcional, `features` JSONB opcional, `is_active`, timestamps | Catálogo global de MedSync; precio en pesos chilenos, nunca definido por el frontend. |
| `subscriptions` | `id`, `medical_center_id`, `plan_id`, `status`, `started_at`, `renews_at`, `ended_at` opcional, timestamps | Una suscripción vigente por centro; `status`: `TRIAL`, `ACTIVE`, `EXPIRED`, `SUSPENDED`. |
| `subscription_payments` | `id`, `subscription_id`, `amount_clp`, `status`, `due_at`, `paid_at` opcional, `provider_reference` opcional, timestamps | `status`: al menos `PENDING`, `PAID`, `OVERDUE`; no implementar cobro hasta definir proveedor. |
| `service_prices` | `id`, `medical_center_id`, `service_id`, `amount_clp`, `effective_from`, `effective_to` opcional, timestamps | Historial de precio por prestación para calcular ingresos y pérdidas del centro sin alterar datos de otros centros. |

Para los reportes económicos, agregar índices por `(medical_center_id, appointment_date, status)`, `(medical_center_id, service_id)` y `(medical_center_id, professional_id)`. Las consultas deben agregar únicamente citas del centro resuelto y no exponer pacientes ni información clínica.

## Reglas de negocio acordadas

### Activación de fichas creadas por recepción

`patients.user_id` debe ser nullable. Cuando recepción cree una ficha, no se crea una cuenta ni contraseña. Si el paciente se registra posteriormente con el mismo `medical_center_id`, RUT y correo, el backend crea el usuario, la fila `center_users` con rol `PACIENTE` y vincula `patients.user_id` a ese usuario. No debe crearse una segunda ficha. Si coincide solo RUT o solo correo, se rechaza el registro y recepción debe corregir los datos. En producción este flujo debe verificar identidad o correo antes de completar la vinculación.

El CRUD de Pacientes usa `patients`, `patient_addresses` y `health_insurances` de la conexión `center`; no necesita migraciones nuevas. La dirección principal se lee y actualiza en `patient_addresses.address_line`, no en una columna `patients.address`. Alta y edición se confirman en una transacción de la base clínica. Una ficha vinculada conserva su correo hasta definir el cambio coordinado con `core.users`; este flujo no introduce escrituras entre las dos bases.

### Cambios de citas

El paciente puede cancelar o reprogramar hasta 24 horas antes de `appointment_date + start_time`. Recepción puede gestionar la agenda fuera de ese plazo. Una cita solo puede pasar a `ATENDIDA` desde su hora de inicio y a `NO_SHOW` después de su hora de término. Estas reglas se validan en backend con la zona horaria del centro, además de ocultarse en la interfaz.

### Reserva creada por recepción

Una recepción selecciona un `patients.id` existente y activo del centro resuelto. La API debe validar esa fila en la conexión clínica del tenant y guardar `appointments.patient_id` con `source = RECEPCION`; el paciente autenticado nunca puede enviar ni sustituir ese identificador y sus reservas se crean con `source = WEB`. No se requieren tablas nuevas: se reutilizan `patients`, `appointments` y `appointment_history`, preservando las FKs, trazabilidad e índices ya definidos.

### Reasignación por ausencia de profesional

Cuando recepción reasigne una cita, conservar la cita original y actualizar solo su `professional_id` dentro de una transacción. Crear una fila inmutable en `appointment_history` con `event_type = REASIGNACION`, los identificadores anterior y nuevo del profesional, y `reason` obligatorio (máximo 300 caracteres). El payload HTTP usa `reassignment_reason`, que backend persiste en `reason`. Ambos profesionales deben pertenecer al mismo centro que la cita; el reemplazo debe estar activo y relacionado con la especialidad de la prestación.

Agregar claves foráneas desde `appointment_history.old_professional_id` y `appointment_history.new_professional_id` hacia `professionals(id)`, índices para ambas columnas si se consultará el historial por profesional, y una validación de aplicación que impida registrar una reasignación sin el par completo de IDs y motivo. La comprobación de disponibilidad y solapamiento debe ejecutarse antes de actualizar la cita, en la misma transacción.

### Consentimiento y trazabilidad

Guardar `consent_at` y `consent_version`, no solo un booleano. Los cambios de citas permanecen en `appointment_history`. En producción, un resultado publicado no se elimina físicamente: el profesional lo deja `VOIDED`, registra motivo, usuario y fecha, y el paciente deja de verlo. Los borradores pueden eliminarse o archivarse según la política acordada.

### Decisiones que deben cerrarse antes de producción

- Suscripción `EXPIRED` o `SUSPENDED`: decidir si bloquea todo, deja acceso de solo lectura o aplica días de gracia.
- Recepción con permiso de carga: definir si puede consultar todos los resultados del centro o solo los borradores que cargó; aplicar mínimo privilegio.
- Tamaño y formatos definitivos de archivos clínicos, retención de documentos, respaldos y auditoría.

### Transición del catálogo de especialidades (24-10-2026)

La tabla `specialties` descrita arriba representa el diseño clínico local previo. El PR #19 agregó en Core `specialties` y `medical_center_specialties`, pero las FK de `services.specialty_id` y `professional_specialty.specialty_id` aún apuntan a `center.specialties`. El diseño objetivo usa la relación Core para la selección de cada centro y referencias lógicas desde la base clínica a IDs globales. Antes de retirar tablas o FK locales se requiere un mapeo por centro, validación de todas las referencias, adaptación del backend y pruebas de reserva e historial. El procedimiento propuesto y sus verificaciones están en `../Base de datos/README_BD.md`; no se ejecutó ninguna migración en esta entrega.

## Estado implementado en Core: aprovisionamiento e incorporación

La migración `2026_10_31_000001` agrega `medical_centers.provisioning_status` (`PENDING|READY|FAILED`) y `provisioned_at`. Los centros preexistentes se consideran `READY`; uno nuevo solo se activa al verificar su base clínica. `database_name` se genera en Laravel y jamás proviene del cliente. La base nueva recibe migraciones Center y previsiones iniciales, sin pacientes ni citas.

La identidad permanece en `core.users` y el paciente del segundo centro se crea en su propia base; `core.center_users` agrega una membresía `PACIENTE` al mismo usuario global. La unicidad `(medical_center_id,user_id)` impide duplicar su rol en el centro. La política objetivo de correos duplicables por centro continúa pendiente: el esquema actual exige correo global único. No crear claves foráneas entre bases físicas.

### Invitaciones de acceso (paso 3)

La migración Core `2026_10_31_000002` agrega `center_users.invitation_pending` y `invitation_sent_at`. La cuenta permanece en `core.users`; asignar ADMIN o RECEPCIONISTA crea/reutiliza una sola fila de `center_users` por centro sin modificar contraseñas existentes. La activación por token limpia el estado pendiente.

### Autorización por equipo (paso 4)

Spatie persiste roles y asignaciones en Core con Teams por `medical_center_id`; no se duplican tablas de permisos en cada base clínica. La membresía única `(medical_center_id,user_id)` mantiene un rol por centro y su `is_active` determina el acceso. Cambiar ADMIN/RECEPCIONISTA actualiza esa fila y sincroniza Spatie; la misma cuenta puede conservar otro rol en otro centro. El catálogo fijo se consulta por API en modo lectura. Este paso no añade migraciones de esquema.

## Pasos 5 y 6 · 31-10-2026
Resultados, precios y reportes (pasos 5 y 6): ver `README_RESULTADOS_PRECIOS_REPORTES.md` en la raíz MedSync. API de archivos privados, permisos por centro, vigencia de tarifas e indicadores estimados; aplicar la migración Core de permisos y respaldar almacenamiento local privado.

## Paso 7: estado comercial persistido (31-10-2026)
Core `plans`, `subscriptions` y `subscription_payments` son la fuente comercial. La suscripción abierta es única por centro. La migración `2026_10_31_000004` agrega precio de contratación y actor del pago manual; `2026_10_31_000005` impide referencias duplicadas por suscripción. Los campos comerciales de `medical_centers` son de compatibilidad; la interfaz lee la suscripción abierta. Ver `README_SUSCRIPCIONES_Y_REVISION_FINAL.md` en la raíz MedSync.

## Correcciones de revisión · 02-11-2026

Core incorpora `commercial_inquiries` para contactos comerciales sin datos clínicos y `medical_centers.public_description` para la ficha pública. La dirección usa `medical_center_addresses`, sin duplicar columnas. Las especialidades públicas se derivan de `medical_center_specialties` y del catálogo global activo. El valor de una prestación se consulta en la base clínica del centro y en `service_prices` según la fecha de cita; no se infiere de los reportes ni se registra como pago. Respaldar Core y todas las bases Center antes de aplicar migraciones; los respaldos locales no forman parte del repositorio.

## Verificación de migraciones y membresías · 03-11-2026

La migración Center `2026_11_02_000001` solo retira `specialties` cuando está vacía; conserva filas de `services` y `professional_specialty` con IDs globales y tolera claves foráneas ya retiradas por Core. Los centros anteriores pueden tener el registro de migraciones en Core, sin tabla `migrations` en cada base Center; consultar `scripts/audit_migration_status.php` antes de decidir cómo aplicar nuevas migraciones. No inicializar un registro local ni ejecutar todas las migraciones Center sobre bases existentes sin reconciliar previamente ese historial. `center_users.patient_id` no tiene FK entre bases; su integridad se verifica en la aplicación por centro, usuario y correo.

Para nuevas clínicas, `medical_centers.database_name` se genera desde el slug (`medsync_` más slug con guiones bajos), con límite PostgreSQL de 63 bytes y sufijo hash estable para slugs largos. Antes de aprovisionar se rechazan nombres ya presentes en Core o PostgreSQL. Un reintento de aprovisionamiento puede reutilizar únicamente la base previamente creada para su mismo registro `FAILED`. Los nombres históricos con ULID siguen siendo referencias válidas; no cambiar esta columna ni renombrar bases existentes al editar el slug.

## Catálogo base y asignación de pagos · 20-11-2026

Core agrega `platform_services` y `platform_service_prices` con vigencias. Cada base Center agrega `services.platform_service_id` como referencia lógica opcional, sin FK entre bases; `care_indications` conserva origen e ID del precio usado, además del monto existente. `patient_payment_allocations` distribuye abonos entre cargos del mismo paciente, validado bajo bloqueo transaccional en la aplicación. La migración Center asigna abonos activos históricos en orden de cargo y falla si el saldo histórico es inconsistente, sin borrar filas. Core y todas las bases Center requieren respaldo y auditoría de historia de migraciones antes de aplicar los cambios.

## Migraciones de estabilización · 22-11-2026

Center agrega `services.is_shared_exam` (booleano, valor inicial falso), `patient_payments.idempotency_key` y `request_hash` (nulos para pagos antiguos), con índice único `(patient_id, idempotency_key)`. Los datos existentes se conservan. La categoría continúa opcional en la base para filas anteriores; ADMIN debe clasificarla mediante la API antes de vincularla. Se probaron migraciones nuevas y actualización desde esquema anterior con datos representativos en PostgreSQL temporal. Antes de actualizar centros reales, respaldar y reconciliar el registro de migraciones específico de cada centro según `scripts/audit_migration_status.php`; no asumir que `php artisan migrate` puede ejecutarse sin esa revisión. Ver `ESTABILIZACION_2026_11_22.md`.

## Avisos por correo de cobro · 28-11-2026

Cada base Center incorpora `charge_email_notifications` con una fila única por `care_indication_id`, estado de envío, número de intentos, próxima fecha y último error. No se guarda el texto ni el email en esta tabla; el destinatario se lee de la ficha local al enviar. La fila se crea en la misma transacción que convierte la prestación en cargo. La migración nueva no modifica cargos anteriores ni crea avisos retroactivos. Respaldar y auditar el historial de migraciones de **todos** los centros antes de aplicarla; el comando de reintento resuelve cada conexión exclusivamente desde `core.medical_centers`.
