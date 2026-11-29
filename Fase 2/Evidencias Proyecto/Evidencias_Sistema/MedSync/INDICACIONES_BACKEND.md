# Indicaciones para backend — MedSync

## Objetivo

Implementar una API REST con Laravel, PostgreSQL, Eloquent, Sanctum y Spatie Permission que sustituya los datos demo de `medsync_frontend`. El contrato inicial está en `medsync_frontend/docs/api-contract.md` y el modelo requerido en `REQUERIMIENTOS_BD.md`.

## Orden recomendado de implementación

1. Contrastar los diagramas, respaldos y documentación ubicados en `../Base de datos` con `REQUERIMIENTOS_BD.md` antes de modificar el esquema mediante migraciones.
2. Instalar y configurar Sanctum y Spatie Permission; crear el superadministrador de plataforma y los roles del centro.
3. ✅ Resolver el centro para rutas clínicas mediante sesión: tras `auth:sanctum`, el middleware valida `active_medical_center_id`, `medical_centers.is_active` y la membresía activa en `center_users`; configura la conexión `center` desde `medical_centers.database_name`. Nunca usar un `medical_center_id` ni nombre de base libre enviado por el cliente.
4. Implementar autenticación, sesión, `GET /api/v1/me` y el bootstrap mínimo por rol.
5. Implementar catálogos, fichas de pacientes y profesionales, horarios, disponibilidad y agenda.
6. Implementar resultados médicos con almacenamiento privado y publicación por profesional.
7. Reemplazar gradualmente el proveedor mock del frontend por llamadas a `clinicApi`; no conectar las páginas directamente con Eloquent ni rutas HTTP.

## Reglas ya acordadas con frontend

### Ficha previa y activación de cuenta

Recepción puede crear una ficha de paciente sin cuenta. Cuando el paciente se registre con el mismo RUT y correo dentro del mismo centro, se debe vincular la nueva cuenta con esa ficha existente y no crear otra. Si solo coincide uno de esos datos, rechazar la operación y pedir corrección a recepción. En producción agregar verificación de identidad o correo antes de activar la cuenta.

### Agenda

El paciente puede cancelar o reprogramar hasta 24 horas antes de la hora de inicio. Recepción puede hacerlo fuera de ese plazo. Una cita no puede marcarse `ATENDIDA` antes de su hora de inicio ni `NO_SHOW` antes de su hora de término. Calcular todos los plazos con la zona horaria del centro y repetirlos en Form Requests, servicios y pruebas.

### Reasignación por ausencia de profesional

Recepción puede reasignar una cita pendiente o confirmada cuando el profesional original no puede atender. El endpoint de reprogramación acepta `professional_id` y `reassignment_reason` cuando quien ejecuta la acción sea `RECEPCIONISTA`; pacientes y profesionales no pueden enviar esos campos.

- Validar que el profesional de reemplazo esté activo, pertenezca al centro resuelto y atienda la especialidad de la prestación de la cita.
- Validar de forma transaccional la disponibilidad, duración y ausencia de solapamientos del profesional de reemplazo para la fecha y hora solicitadas. No confiar en el horario calculado por React.
- Recalcular `end_time`, actualizar `professional_id` y registrar un evento inmutable `REASIGNACION` con profesional anterior, nuevo profesional, motivo, actor y fecha. El motivo es obligatorio y de máximo 300 caracteres.
- Autorizar solo a recepción; no exponer el cambio de profesional en las rutas de paciente. Devolver la cita con sus resúmenes de prestación y profesional actualizados.
- Añadir feature tests para permisos, aislamiento de tenant, especialidad incompatible, profesional inactivo, horario ocupado, historial y reasignación fuera de la ventana de 24 horas por recepción.

### Agenda real de recepción

El frontend de recepción ya no debe usar pacientes, prestaciones, profesionales ni horas mock para reservar o reprogramar. El backend debe entregar `GET /api/v1/patients` exclusivamente a `RECEPCIONISTA`, con el mínimo necesario para seleccionar un paciente activo (`id`, nombre y RUT), y aceptar `patient_id` únicamente cuando una recepción hace `POST /api/v1/appointments`.

Pacientes de recepción reutiliza ese listado y lo amplía con datos administrativos de la ficha. `POST /api/v1/patients` crea la ficha sin cuenta; `GET/PATCH /api/v1/patients/{id}` consulta y corrige la ficha del tenant resuelto. `PACIENTE` puede consultar y editar únicamente su propia ficha según `center_users.patient_id`, sin modificar RUT, correo de acceso, previsión ni consentimiento. Recepción puede corregir el correo de una ficha sin cuenta; una ficha vinculada requiere un flujo separado para actualizar también `core.users`. `ADMIN`, `PROFESIONAL` y `SUPER_ADMIN` no reciben acceso a estas rutas.

- Para recepción, el servidor resuelve y valida el paciente activo dentro del tenant y crea la cita con `source = RECEPCION`.
- Para paciente, `patient_id` no se acepta: el servidor mantiene la resolución desde la sesión y crea con `source = WEB`.
- Catálogo, profesionales compatibles y horarios continúan saliendo de `/v1/services`, `/v1/services/{service}/professionals` y `/v1/appointments/available-slots`; toda validación final permanece en el servidor.

### Informes clínicos

El profesional responsable carga, publica y administra sus informes. Un informe publicado no se borra físicamente en producción: se anula con estado `VOIDED`, motivo, fecha y usuario responsable; el paciente deja de verlo. Los borradores pueden eliminarse o archivarse según la política clínica. Recepción, si tiene permiso de carga, nunca publica y debe recibir solo el acceso mínimo necesario.

## Aislamiento SaaS obligatorio

- El portal de cada centro usa una ruta o dominio propio. El paciente nunca debe seleccionar ni descubrir otros centros que usen MedSync.
- Todo recurso clínico se consulta y modifica solo dentro del `medical_center_id` resuelto en servidor.
- El mismo correo o RUT puede existir en centros distintos. Aplicar índices únicos compuestos por centro.
- Las policies, queries de Eloquent y validaciones deben comprobar centro, relación de usuario y rol. No confiar en los permisos que muestra React.
- `SUPER_ADMIN` administra centros, planes y suscripciones; no puede ver pacientes, agenda ni documentos clínicos. Las cuentas de centro no acceden a rutas de plataforma.

## Responsabilidades por rol

| Rol | Puede hacer | No puede hacer |
| --- | --- | --- |
| `SUPER_ADMIN` | Crear o desactivar centros, gestionar plan y suscripción, asignar administrador inicial | Acceder a agenda, fichas de pacientes o resultados clínicos |
| `ADMIN` | Gestionar usuarios, roles, profesionales, especialidades, prestaciones, horarios base, tipos de resultado y reportes agregados | Crear/modificar citas, revisar pacientes o resultados clínicos |
| `RECEPCIONISTA` | Crear fichas de pacientes, agenda, citas, cambios y reprogramaciones | Otorgar roles, crear profesionales o publicar resultados |
| `PROFESIONAL` | Consultar su agenda, cargar borradores y publicar sus propios resultados | Gestionar otros profesionales o centros |
| `PACIENTE` | Registrarse en su portal, crear reservas permitidas, ver sus propios resultados publicados | Ver datos de otros pacientes o informes en borrador |

El permiso opcional `results.upload` puede habilitar a recepción a cargar borradores, pero nunca a publicar.

## Endpoints y respuestas

Usar prefijo `/api/v1`, respuestas de recursos como `{ "data": ... }`, paginación estándar de Laravel y errores de validación como `{ "message": "...", "errors": { "campo": ["..."] } }`.

- Autenticación: `GET /sanctum/csrf-cookie`, `GET /api/public/centers`, `POST /api/login`, `POST /api/logout`, `GET /api/v1/me`, `POST /api/register`. El login clínico recibe `email`, `password` y `center_slug`; Laravel valida el slug y la membresía antes de guardar el centro activo en sesión. El registro también exige `center_slug`, valida que el centro esté activo en Core y resuelve su base clínica antes de consultar o crear pacientes.
- Agenda: `GET/POST/PATCH /api/v1/appointments`, `GET /api/v1/appointments/{id}`, `GET /api/v1/appointments/{id}/history`, `GET /api/v1/slots`; recepción obtiene sus pacientes activos desde `GET /api/v1/patients`. El historial se lee desde la base clínica del centro activo; recepción ve las citas del centro y paciente/profesional solo las propias. El motivo interno no se entrega al paciente.
- Gestión del centro: `GET/POST/PATCH /api/v1/patients`, `/professionals`, `/specialties`, `/services`, `/availability`, `/result-types`.
- Resultados: `GET/POST /api/v1/results`, `POST /api/v1/results/{id}/publish`, `GET /api/v1/results/{id}/document`.
- Plataforma: `GET/POST/PATCH /api/v1/platform/centers` y `PUT /api/v1/platform/centers/{id}/administrator`.

Las rutas y cargas completas están documentadas en `medsync_frontend/docs/api-contract.md`.

Para reasignación, `PATCH /api/v1/appointments/{appointment}/reschedule` debe admitir opcionalmente:

```json
{
  "appointment_date": "2026-10-10",
  "start_time": "10:30",
  "professional_id": 42,
  "reassignment_reason": "Ausencia por licencia médica"
}
```

`professional_id` y `reassignment_reason` se procesan como una unidad: ambos son obligatorios si la persona cambia, y ambos se omiten para una reprogramación normal.

## Validaciones necesarias

- Validar RUT chileno con módulo 11 en servidor, además de formato, correo, teléfono, fecha de nacimiento y consentimiento al registrar pacientes.
- Validar contraseña, confirmación, correo único dentro del centro y RUT único dentro del centro.
- En la activación de una ficha existente, exigir coincidencia conjunta de RUT y correo; no permitir que una coincidencia parcial cree o vincule una cuenta.
- Al reservar, calcular disponibilidad en servidor, verificar horario del profesional, duración de la prestación y evitar solapamientos de forma transaccional.
- Aplicar el plazo de 24 horas para cancelación y reprogramación de pacientes; validar los tiempos mínimos antes de `ATENDIDA` y `NO_SHOW`.
- Al crear o modificar relaciones, comprobar que los registros involucrados pertenezcan al mismo centro.
- Al publicar un resultado, validar que el profesional sea responsable, que el registro esté en borrador y que paciente, atención y tipo correspondan al mismo centro.

## Archivos y seguridad

- Usar el disco privado de Laravel para documentos; servirlos solo mediante una ruta autorizada.
- Nunca almacenar archivos clínicos como `data:` o base64 en producción.
- Validar MIME real, extensión, tamaño, nombre seguro y autorización de descarga. Mantener una lista inicial de PDF, PNG, JPEG y TXT.
- Configurar CORS, `SANCTUM_STATEFUL_DOMAINS`, cookies seguras y dominio de sesión para el portal correspondiente.
- Registrar cambios de citas y, si se implementa `audit_logs`, cambios administrativos relevantes.
- Mantener trazabilidad de resultados anulados y de descargas de documentos clínicos cuando corresponda.

## Criterios de entrega para backend

- Migraciones reproducibles desde una base PostgreSQL vacía y seeders con datos ficticios.
- Feature tests para aislamiento entre dos centros, permisos de cada rol, RUT, creación de citas, prevención de solapamientos y acceso a resultados.
- Ninguna consulta clínica puede devolver registros de otro centro.
- Documentar variables de entorno, comandos de instalación y cómo ejecutar pruebas en `medsync_backend/README.md`.
- Antes de conectar el frontend, acordar con el equipo las estructuras JSON definitivas y actualizar `medsync_frontend/docs/api-contract.md` si cambian.
- Acordar el comportamiento comercial de suscripciones vencidas o suspendidas, el alcance de recepción sobre informes y los límites definitivos de archivos antes de habilitar producción.

## Integración comercial de frontend

Las vistas de plataforma incorporan gestión comercial de centros, planes y suscripciones; las vistas del `ADMIN` muestran indicadores económicos únicamente de su propio centro. La interfaz usa valores temporales mientras no existen endpoints, pero backend debe reemplazarlos sin que el cliente pueda elegir otro centro.

- Plataforma (`SUPER_ADMIN`): exponer centros con plan, estado de suscripción, fecha de inicio, próxima renovación, usuarios/profesionales asociados, valor mensual y estado de pago. Agregar `GET /api/v1/platform/centers/{id}/subscription` y `PATCH /api/v1/platform/centers/{id}/subscription`; solo `SUPER_ADMIN` puede consultar o cambiar estos recursos.
- Administración del centro (`ADMIN`): exponer `GET /api/v1/commercial/summary?from=&to=&professional_id=&service_id=` y `GET /api/v1/commercial/reports` resueltos exclusivamente desde el centro autenticado. Deben devolver ingresos estimados, atenciones, ticket promedio, cancelaciones, no-show, pérdidas estimadas, series mensuales y agrupaciones por servicio/profesional.
- Los importes comerciales no se calculan ni se aceptan desde React. El servidor debe usar precios, pagos y citas de su propio centro, aplicar autorización por rol/centro y devolver agregados sin datos clínicos identificatorios innecesarios.

## Observación de especialidades globales (24-10-2026)

El frontend presenta el catálogo global a `SUPER_ADMIN` y la selección del centro a `ADMIN`, pero las rutas correspondientes aún son **propuestas**. Implementar los contratos de `medsync_frontend/docs/api-contract.md` y la guía del `medsync_backend/README.md`. Mantener `GET/POST/PATCH /api/v1/availabilities` tal como está; React agrupa sus filas por profesional. No convertir `POST /api/v1/specialties` local en operación global sin migración coordinada. El servidor debe derivar el centro de la sesión, validar `core.medical_center_specialties`, impedir que `SUPER_ADMIN` consulte datos clínicos y cubrir los permisos con pruebas de dos centros.

## Pasos 1 y 2 implementados: centros y paciente global en otro centro

La creación de centros se ejecuta solo para `SUPER_ADMIN`: Core genera `database_name`, crea una base PostgreSQL nueva, aplica migraciones Center y previsiones, verifica tablas y marca `READY`. En error conserva el centro `FAILED` e inactivo para reintentar. El usuario PostgreSQL necesita `CREATEDB`. El estado de suscripción se registra en Core, pero cobro y renovaciones no están automatizados.

Una cuenta global autenticada sin membresía en el centro elegido recibe un estado explícito y puede cancelar o confirmar su ficha local. La sesión conserva un ID de centro validado, nunca un nombre de base enviado por React. El correo sale del usuario autenticado; RUT y correo duplicados requieren verificación por recepción. Crear paciente clínico y membresía Core exige compensación entre bases e idempotencia. No copiar fichas, citas ni resultados de otro centro. El paso 3 de ADMIN y recepción se incorporó a esta entrega.

### Paso 3 incorporado: ADMIN y recepción

Se eligió invitación por correo, siguiendo el flujo ya existente para profesionales. `SUPER_ADMIN` crea/asigna únicamente ADMIN, y un ADMIN del centro crea/asigna únicamente RECEPCIONISTA de su tenant. Reutilizar la identidad Core sin cambiar su contraseña, mantener una sola membresía por cuenta y centro y revocar acceso mediante `is_active`. Una cuenta nueva recibe un token temporal; registrar envío fallido y permitir reenvío. No exponer tokens ni datos clínicos en rutas de plataforma.

### Cierre del paso 4: matriz de roles

El catálogo Spatie es fijo y se expone solo en modo lectura al ADMIN. Usar `medsync_backend/docs/MATRIZ_ACCESO_ROLES.md` como matriz vigente por endpoint; confirmar `401`, `403`, propiedad de paciente/profesional, centro/membresía inactivos y una misma cuenta con roles distintos en dos centros. `SUPER_ADMIN` no abre rutas clínicas salvo `/api/v1/me` para recuperar su identidad global. La transición entre ADMIN y RECEPCIONISTA se hace sobre la fila existente de `center_users`, únicamente desde plataforma; no se combinan roles dentro del mismo centro. Los resultados e informes siguen pendientes de backend propio.

## Pasos 5 y 6 · 31-10-2026
Resultados, precios y reportes (pasos 5 y 6): ver `README_RESULTADOS_PRECIOS_REPORTES.md` en la raíz MedSync. API de archivos privados, permisos por centro, vigencia de tarifas e indicadores estimados; aplicar la migración Core de permisos y respaldar almacenamiento local privado.

## Paso 7 y revisión final · 31-10-2026
Planes, suscripciones y pagos manuales se guardan en Core; plataforma y centro leen el mismo estado. No hay cobro integrado ni afirmación automática de «pago al día». La revisión integral y sus pendientes están en `README_SUSCRIPCIONES_Y_REVISION_FINAL.md` de la raíz MedSync.

## Correcciones de revisión · 02-11-2026

La página pública `/planes` consulta planes activos reales y crea solicitudes comerciales en Core; solo `SUPER_ADMIN` puede leerlas. Solicitar información no crea un centro, suscripción ni pago. El formulario debe excluir datos clínicos. El directorio público usa únicamente centros activos; descripción, dirección y especialidades provienen del registro Core del centro, nunca de un nombre de base suministrado por el navegador. La reserva comunica al paciente la tarifa vigente para la fecha elegida y distingue «sin precio informado» de cero pesos; la cita `PENDIENTE` no se computa como ingreso cobrado.

## Integridad de fichas y direcciones · 03-11-2026

Para una membresía `PACIENTE`, el login y cada petición clínica comprueban existencia, actividad, `user_id` y correo de la ficha local en el centro resuelto por Core. Una referencia ausente o reutilizada no habilita acceso. El usuario autenticado puede completar una ficha nueva o reutilizar una ficha propia solo tras confirmar RUT y fecha de nacimiento; una ficha de recepción sin titularidad probada requiere verificación presencial. La membresía Core se actualiza en su misma fila. La cuenta global se confirma primero; si falla una escritura posterior, el reintento recupera la ficha propia sin duplicarla. No se enlaza una ficha preexistente por mera coincidencia de RUT y correo en el registro público.

Los centros se crean y editan con códigos CUT de región y comuna validados contra el catálogo territorial existente. Core conserva los nombres canónicos en `medical_center_addresses`; una edición sin cambios de dirección mantiene los nombres históricos.

### Nombre de base para centros nuevos · 03-11-2026

El servidor deriva `database_name` del slug validado: `clinica-maipu` produce `medsync_clinica_maipu`. Si supera 63 bytes, conserva un prefijo legible y agrega un sufijo estable para evitar colisiones por truncamiento. Antes de crear el centro comprueba que el nombre no esté asignado en Core ni exista ya en PostgreSQL. Los centros existentes conservan su `database_name` al editar el slug; no se renombran bases ni se modifican fichas clínicas.

## Prestaciones y cobros para defensa · 20-11-2026

Catálogo y precios base pertenecen a Core y solo los administra `SUPER_ADMIN`. El centro crea o vincula explícitamente su prestación local al ID global; `ADMIN` puede definir una vigencia propia. El precio efectivo es propio si existe y, en otro caso, base. El profesional asignado puede generar deuda directa en cita `ATENDIDA` o mantener la indicación sin deuda. Recepción asigna pagos manuales a cargos; el paciente consulta exclusivamente sus cargos del centro activo. El módulo no procesa pagos electrónicos. La ayuda de DV en React solo completa el cuerpo cuando no parece un RUT completo válido; el backend sigue validando el RUT completo.

## Estabilización de prestaciones y pagos · 22-11-2026

Una prestación local antigua sin categoría permanece visible y ADMIN puede clasificarla antes de vincularla. Un vínculo exige la misma categoría local y global; ambos lados rechazan cambios que lo invaliden. El profesional solo registra prestaciones de la especialidad de la cita, salvo un examen marcado explícitamente como compartido. `DIAGNOSIS` es una prestación diagnóstica cobrable, no el diagnóstico clínico de una ficha. Los abonos manuales exigen una clave UUID por operación para reconocer reintentos; repetir la misma operación devuelve el pago original. Ver `ESTABILIZACION_2026_11_22.md`.

## Aviso por correo de cobro · 28-11-2026

El backend crea un aviso Center único al pasar un cargo a `CHARGED` (cobro directo o confirmación de indicación). Tras confirmar la transacción, intenta enviarlo al correo de la ficha local; una falla del servidor de correo no deshace el cargo y el comando programado reintenta. La API no recibe destinatario ni centro para este envío. No se envía por una mera indicación ni por registrar un abono. Configuración y operación: `medsync_backend/README.md`.
