# Matriz de permisos de FlowOps

Las reglas viven en `shared/access.ts`. El cliente y la API importan los mismos helpers.

## Cuentas globales y administrador del sistema

| Concepto | Condición | Alcance |
| --- | --- | --- |
| `isGlobalUser` | `role === "admin"` **o** `isSystemAdmin === true` | Acceso a todos los establecimientos. Gestión de menú y operaciones. Listados sin filtro de sede. |
| `isSystemAdminUser` | `isSystemAdmin === true` | Exclusivo de `POST /api/users/create`, `POST /api/admin/seed`, `GET /api/admin/db-status` y de editar cuentas con `isSystemAdmin`. Un `admin` sin ese flag **no** es administrador del sistema. |

`requireRole(...roles)` deja pasar a `isSystemAdminUser` aunque su rol no esté en la lista. Sin sesión responde `401`. Con sesión y rol insuficiente responde `403`.

En rutas con `:id`, la API comprueba primero el establecimiento. Un recurso de otra sede responde `404` (anti-IDOR), aunque el rol tampoco pudiera mutarlo en su propia sede.

## Helpers

| Helper | Quién pasa |
| --- | --- |
| `canManageUsers` | `manager` o `isGlobalUser` |
| `canManageMenu` | `manager` o `isGlobalUser` |
| `canEditOperations` | `manager`, `lead` o `isGlobalUser` |
| `canDeleteInventory` | `manager` o `isGlobalUser` |
| `canEditUserRoles` | Igual que `canManageUsers` |
| `canEditUserProfile` | Global, o misma sede y rango inferior. Nadie sin `isSystemAdmin` edita una cuenta `isSystemAdmin`. |
| `canAccessEstablishment` | `isGlobalUser` o la misma sede |

Aprobar, rechazar o eliminar usuarios usa el rango (`hasLowerRank`) y la sede, no un único rol. Un `lead` puede aprobar a un `employee` de su sede. Un `employee` no puede asignar roles.

## Permisos por rol

`Sí` = permitido. `Sede` = solo en su establecimiento. `Rango` = misma sede y rol inferior. `No` = denegado.

| Recurso / acción | isSystemAdmin | admin | manager | supervisor | lead | employee |
| --- | --- | --- | --- | --- | --- | --- |
| Ver datos de todas las sedes | Sí | Sí | Sede | Sede | Sede | Sede |
| Ver menú, inventario, equipos, tareas, checklists, chat, timeline, ventas | Sí | Sí | Sede | Sede | Sede | Sede |
| Crear / editar / borrar menú e ingredientes | Sí | Sí | Sede | No | No | No |
| Crear / editar inventario; crear / editar / borrar equipos, tareas del horario y plantillas de checklist | Sí | Sí | Sede | No | Sede | No |
| Borrar inventario | Sí | Sí | Sede | No | No | No |
| Registrar venta o merma, completar tarea o checklist, informar el estado de un equipo | Sí | Sí | Sede | Sede | Sede | Sede |
| Ver emails y teléfonos de otros usuarios | Sí | Sí | Sede | No | No | No |
| Asignar roles al editar un perfil | Sí | Sí | Sede | No | No | No |
| Aprobar / rechazar / desactivar usuarios | Sí | Rango global | Rango | Rango | Rango | No |
| Editar perfil de otro usuario | Sí | Rango global | Rango | Rango | Rango | No |
| Editar una cuenta `isSystemAdmin` | Sí | No | No | No | No | No |
| `POST /api/users/create` | Sí | No | No | No | No | No |
| `POST /api/admin/seed` | Sí | No | No | No | No | No |
| `GET /api/admin/db-status` | Sí | No | No | No | No | No |
| Indicar `establishment` al crear un recurso | Sí | Sí | No | No | No | No |

La interfaz oculta edición de operaciones y borrado de inventario según `canEditOperations` y `canDeleteInventory`, y la API aplica las mismas reglas. Completar trabajo diario sigue disponible para cualquier cuenta autenticada de la sede: un `PATCH` que solo toque `status` o `lastIssue` en equipos, o `completed` en tareas y checklists, no exige `canEditOperations`. Si incluye cualquier otro campo, sí lo exige.

## Endpoints protegidos por rol

| Endpoint | Middleware / regla | 401 | 403 | 404 |
| --- | --- | --- | --- | --- |
| `POST /api/menu` | `requireRole("admin", "manager")` | Sin sesión | Rol insuficiente | — |
| `PATCH/DELETE /api/menu/:id` | Sede, luego `canManageMenu` | Sin sesión | Misma sede, rol insuficiente | Otra sede o id inexistente |
| `POST /api/menu/:menuItemId/ingredients` | Sede, luego `canManageMenu` | Sin sesión | Misma sede, rol insuficiente | Otra sede o id inexistente |
| `PATCH/DELETE /api/ingredients/:id` | Sede, luego `canManageMenu` | Sin sesión | Misma sede, rol insuficiente | Otra sede o id inexistente |
| `POST /api/inventory`, `POST /api/equipment`, `POST /api/checklists`, `POST /api/tasks` | `canEditOperations` | Sin sesión | Rol insuficiente | — |
| `PATCH /api/inventory/:id` | Sede, luego `canEditOperations` | Sin sesión | Misma sede, rol insuficiente | Otra sede o id inexistente |
| `DELETE /api/inventory/:id` | Sede, luego `canDeleteInventory` | Sin sesión | Misma sede, rol insuficiente | Otra sede o id inexistente |
| `PATCH /api/equipment/:id` | Sede, luego `canEditOperations` salvo que solo cambie `status` / `lastIssue` | Sin sesión | Misma sede, otro campo sin permiso | Otra sede o id inexistente |
| `PATCH /api/checklists/:id`, `PATCH /api/tasks/:id` | Sede, luego `canEditOperations` salvo que solo cambie `completed` | Sin sesión | Misma sede, otro campo sin permiso | Otra sede o id inexistente |
| `DELETE /api/equipment/:id`, `DELETE /api/checklists/:id`, `DELETE /api/tasks/:id` | Sede, luego `canEditOperations` | Sin sesión | Misma sede, rol insuficiente | Otra sede o id inexistente |
| `GET /api/users`, `GET /api/users/pending` | `requireAuth`; el listado se filtra por sede y rango | Sin sesión | — | — |
| `POST /api/users/:id/approve`, `DELETE /api/users/:id/reject`, `DELETE /api/users/:id` | `requireAuth` y `canReviewUser` | Sin sesión | Rol no asignable | Fuera de sede, rango o cuenta `isSystemAdmin` |
| `PATCH /api/users/:id` | `requireAuth`, sede, luego `canEditUserProfile` | Sin sesión | Misma sede, sin permiso de perfil | Otra sede o id inexistente |
| `POST /api/users/create` | `requireSystemAdmin` | Sin sesión | No es `isSystemAdmin` | — |
| `POST /api/admin/seed` | `requireSystemAdmin` | Sin sesión | No es `isSystemAdmin` | — |
| `GET /api/admin/db-status` | `requireSystemAdmin` | Sin sesión | No es `isSystemAdmin` | — |
