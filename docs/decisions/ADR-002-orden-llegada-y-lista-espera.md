# ADR-002 — Control de concurrencia por orden de llegada y lista de espera en convocatorias

- **Estado:** aceptada
- **Fecha:** 2026-11-29
- **Nivel:** SAD / SSD / SWDD
- **Afecta a:** `MOD-DB-SUPABASE` (`supabase/schema.sql`, `supabase/migrations/20261129_waitlist_atomic.sql`), `MOD-API-BACKEND` (`src/app/api/db/route.ts`, `src/lib/mailer.ts`), `MOD-CORE-DOMAIN` (`src/lib/store.tsx`, `src/types/fut.ts`), `MOD-WEB-PUBLIC` (`src/app/page.tsx`), `MOD-WEB-ADMIN` (`src/app/admin/matches/[id]/page.tsx`)
- **Tipo:** técnica / funcional

## Contexto
Al publicar una convocatoria de partido (p. ej. `max_players = 14`), varios jugadores entran a la vez desde el aviso por correo para conseguir plaza. La implementación anterior comprobaba el conteo en memoria de cliente y mediante tres lecturas HTTP no transaccionales en Node.js (`TOCTOU`), lo que permitía superar el cupo máximo bajo peticiones concurrentes y carecía de lista de espera ordenada por instante de llegada.

Requisitos críticos fijados por el propietario:
1. La suma total de inscritos titulares entre Equipo A y Equipo B **nunca puede superar `max_players`** (permitiendo reparto libre entre equipos, p. ej. 11 vs 3, y cambios de equipo libres para quienes ya tienen plaza).
2. Quienes lleguen con el cupo lleno quedan en **lista de espera por estricto orden de llegada** registrado en servidor con timestamp (`joined_at`) visible públicamente (`#posición`, mote y `HH:mm:ss`).
3. Si dos jugadores compiten por la última plaza en el mismo instante, quien pierde la carrera pasa directamente a `#1` de la lista de espera sin perder su turno.
4. Al producirse una baja entre los titulares (o ampliarse plazas en Admin), el `#1` de la cola **promociona automáticamente** al equipo donde quedó la vacante y recibe notificación por correo.

## Alternativas evaluadas

### Alternativa A — Tabla dedicada `match_waitlist` + Funciones RPC PostgreSQL con `SELECT ... FOR UPDATE`   ✅ ELEGIDA
- **Descripción:** Mantener `match_players` exclusivamente para titulares convocados (añadiendo `joined_at`) y crear `match_waitlist` con `joined_at TIMESTAMPTZ DEFAULT clock_timestamp()` + `seq BIGSERIAL` (desempate determinista sub-milisegundo). Encapsular alta/cambio (`join_match_atomic`), baja+autopromoción (`leave_match_atomic`) y ampliación de cupo (`promote_waitlist_slots_atomic`) en funciones PL/pgSQL que bloquean la fila `matches` con `FOR UPDATE`.
- **Impacto:** ↑ elimina por completo condiciones de carrera; ↓ mantiene intactos todos los cálculos existentes de carrera, bonus de 5 partidos, hitos ICON, autobalanceo y censo de votación MVP que leen `match_players`.
- **Pros / Contras:**
  - *Pros:* Serialización exacta en el motor PostgreSQL (< 1 ms por transacción); imposible superar `max_players`; cero riesgo de contaminar estadísticas con suplentes no convocados; promoción y reemplazo atómicos en una sola transacción.
  - *Contras:* Requiere ejecutar la migración SQL en Supabase para activar las RPCs (mitigado con fallback sin caída en `/api/db`).
- **Coste · Riesgo · Reversibilidad:** Coste medio · Riesgo muy bajo · Reversibilidad alta.
- **Perspectivas:** datos (aislamiento transaccional con row-level lock sobre `matches`), arquitectura (`match_players` conserva su invariante semántica), rendimiento (1 RTT cliente→API y 1 llamada RPC API→PostgreSQL).

### Alternativa B — Columna `status = 'confirmed' | 'waitlist'` dentro de `match_players`   ❌ descartada
- **Descripción:** Guardar tanto titulares como lista de espera en `match_players` diferenciados por una columna `status`.
- **Pros / Contras:** Una sola tabla, pero obliga a filtrar `status = 'confirmed'` en todos los consumidores (`store.tsx`, `rating-bonus.ts`, `progression.ts`, `vote/`, `stats/`, `admin/`); cualquier olvido contaría suplentes como partidos jugados o votantes MVP.
- **Razón del descarte:** Mayor acoplamiento y riesgo de regresión funcional en estadísticas y votaciones.

### Alternativa C — Semáforo / mutex en memoria del proceso Node.js en `/api/db`   ❌ descartada
- **Descripción:** Serializar inscripciones con un lock en memoria en el Route Handler de Next.js.
- **Razón del descarte:** En Vercel Serverless múltiples instancias paralelas atienden peticiones simultáneas sin compartir memoria, por lo que la condición de carrera seguiría existiendo entre instancias.

## Decisión
Se adopta la **Alternativa A**: tabla `match_waitlist` con `clock_timestamp()` + `seq BIGSERIAL`, y tres funciones RPC en PostgreSQL (`join_match_atomic`, `leave_match_atomic`, `promote_waitlist_slots_atomic`) serializadas mediante `SELECT ... FROM matches WHERE id = p_match_id FOR UPDATE`, más envío automático de correo (`sendWaitlistPromotedEmail`) al promocionar desde la cola.

## Consecuencias
- Nueva migración idempotente en `supabase/migrations/20261129_waitlist_atomic.sql` (y reflejada en `supabase/schema.sql`).
- `joinOrSwitchTeam`, `leaveMatch`, `adminAddPlayerToMatch` y `adminRemovePlayerFromMatch` pasan a ser `async` en `src/lib/store.tsx`, esperando confirmación del servidor antes de confirmar plaza o posición de cola.
- `/api/db` incorpora tolerancia pre-migración (`isMissingRelationOrRpc`) para no degradar el servicio si el despliegue web precede unos minutos a la ejecución del SQL en Supabase.
