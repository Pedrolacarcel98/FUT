# ADR-003 — Ciclo "Partido Jugado" con cierre manual por Admin, sustitución 1x1 de reservas y diseño Mobile-First

- **Estado:** aceptada
- **Fecha:** 2026-12-03
- **Nivel:** SAD / SSD / SWDD
- **Afecta a:** `MOD-DB-SUPABASE` (`supabase/migrations/20261203_admin_replace_and_played_flow.sql`), `MOD-CORE-DOMAIN` (`src/lib/match-phase.ts`, `src/lib/rating-bonus.ts`, `src/lib/store.tsx`), `MOD-API-BACKEND` (`src/app/api/db/route.ts`), `MOD-WEB-PUBLIC` (`src/app/page.tsx`, `src/app/vote/`), `MOD-WEB-ADMIN` (`src/app/admin/matches/`), `MOD-UI-FUT` (`FutCard.tsx`, `PlayerCardModal.tsx`, `BottomNav.tsx`)
- **Tipo:** funcional / UX móvil

## Contexto
En uso real tras disputarse un partido con cambios de última hora en el campo, se identificaron tres problemas operativos:
1. Al llegar `match_date`, el partido desaparecía automáticamente de Inicio (`/`) aunque el Administrador aún no hubiera corregido alineaciones, introducido el resultado ni cerrado el acta.
2. El Administrador no disponía de una acción directa para **sustituir un titular por un reserva** cuando el cupo estaba lleno (`14/14`), ni para ajustar equipos cómodamente tras la hora de inicio respetando siempre el cupo máximo (`max_players`).
3. En móviles (`360px–430px`), la cuadrícula de cartas en 2 columnas (`164px` fijos), el `touch-none` en `PlayerCardModal`, los inputs `< 16px` en iOS Safari y los botones compactos de alineación/goles dificultaban la gestión con una mano.

## Alternativas evaluadas

### Alternativa A — Estado "Partido Jugado" visible en Inicio + RPC atómica `admin_replace_match_player` (cupo estricto) + UI Mobile-First   ✅ ELEGIDA
- **Descripción:**
  1. Eliminar la expiración/ocultación automática: todo partido no cerrado manualmente (`status !== 'finished'`) sigue en Inicio (`/`), pasando al llegar `match_date` a mostrarse con etiqueta **`Partido Jugado · Votación MVP Abierta`**, marcador en vivo y acceso directo a votar y gestionar.
  2. Mantener el cupo `max_players` estricto en todas las capas (incluido Admin) e introducir la RPC transaccional `admin_replace_match_player(p_match_id, p_out_player_id, p_in_player_id)` para sustituir 1x1 titulares por suplentes de lista de espera o reservas del club en cualquier fase, sin autopromociones ciegas de cola una vez empezado el partido.
  3. Permitir crear directamente partidos en modo **"Partido ya jugado (Abrir Votaciones)"** (con envío de correo opcional desmarcado por defecto) y reactivar estadísticas/Estado de Forma en vivo sobre todo partido jugado (`isMatchPlayed`).
  4. Adaptar cartas (`sm = 146px`), modales (`touch-pan-y`), formularios (`text-base sm:text-sm` anti-zoom iOS), safe-area inferior y tarjetas táctiles de 2 filas en el panel Admin.
- **Pros / Contras:** Respeta la invariante de cupo máximo, refleja inmediatamente stats/forma tras ajustar equipos y garantiza ergonomía móvil completa.
- **Coste · Riesgo · Reversibilidad:** Coste medio · Riesgo bajo · Reversibilidad alta.

### Alternativa B — Permitir al Admin superar libremente `max_players` sin sustitución 1x1   ❌ descartada
- **Razón del descarte:** Rechazada expresamente por el propietario ("el cupo es el cupo"): la gestión de bajas de última hora debe hacerse sustituyendo titulares por reservas o quitando antes de añadir, nunca excediendo el cupo fijado para el partido.

## Decisión
Se adopta la **Alternativa A**, desplegando `admin_replace_match_player` y las actualizaciones de `join_match_atomic` / `leave_match_atomic` en Supabase, el flujo sin cierre automático en `match-phase.ts` / `page.tsx`, y las 7 mejoras responsive mobile-first.

## Consecuencias
- Los partidos permanecen visibles en Inicio (`/`) con etiqueta de **Partido Jugado** hasta que el Admin pulsa expresamente *Cerrar Partido*.
- Las estadísticas de carrera y el bonus de Estado de Forma (`X/5`) se calculan en vivo sobre cualquier partido jugado (`isMatchPlayed`), reflejando al instante cambios de equipo, sustituciones y goles antes incluso de cerrar la votación MVP.
