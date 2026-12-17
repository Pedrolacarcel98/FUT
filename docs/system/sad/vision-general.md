# SAD — Visión General y Taxonomía de Componentes (FUT)

## Propósito del sistema
**FUT (FUT Pachangas)** es una aplicación web fullstack (PWA) para gestionar partidos amistosos de fútbol ("pachangas") con estética de cartas estilo FIFA / EA FC Ultimate Team: convocatorias abiertas con auto-inscripción por equipo, autobalanceo por media, votaciones MVP post-partido, cartas dinámicas con estado de forma y notificaciones por correo.

## Taxonomía de componentes (Fuente de verdad)

Todos los niveles inferiores (`SSRS`, `SSD`, `SWDD`) se organizan estrictamente según estas categorías:

| Categoría | Identificador | Qué agrupa | Ubicación en código |
|---|---|---|---|
| **Web Pública** | `web-public` | Páginas de jugador: convocatorias (`/`), acceso (`/auth`), perfil (`/profile`), álbum (`/players`), rankings (`/stats`) y votaciones (`/vote`) | `src/app/` (sin `admin/`, `api/`) |
| **Web Admin** | `web-admin` | Panel de administración: dashboard, login, gestión de jugadores (modal + FAB `+`), creación y control de partidos | `src/app/admin/` |
| **UI Compartida** | `ui-fut` | Renderizado de cartas FUT, modal interactivo 3D + exportación PNG, navegación inferior y banner PWA | `src/components/` |
| **Dominio y Estado** | `core-domain` | Store cliente (`FutStoreProvider`), cálculo de estado de forma, progresión post-partido, balanceador de equipos, fases de partido y reescalado de fotos | `src/lib/` + `src/types/fut.ts` |
| **Backend BFF** | `api-backend` | Route Handlers de Next.js (`/api/db`, `/api/notifications/send`, `/api/cron/keep-alive`), cliente Supabase servidor y servicio Nodemailer | `src/app/api/` + `src/lib/supabase/` + `src/lib/mailer.ts` |
| **Persistencia** | `db-supabase` | Esquema relacional PostgreSQL (9 tablas incluyendo `special_cards` + 4 RPCs transaccionales), políticas RLS y bucket público de avatares | `supabase/schema.sql` + `supabase/migrations/` + Supabase Storage |

## Diagrama de arquitectura

```mermaid
flowchart TB
  subgraph Actores["Actores externos"]
    JUG["Jugador (Navegador / PWA móvil)"]
    ADM["Administrador (Navegador)"]
    CRON["Vercel Cron (diario 10:00 UTC)"]
  end

  subgraph NextApp["Aplicación Next.js 15 (Vercel)"]
    PUB["web-public (Páginas Jugador)"]
    WEBADM["web-admin (Panel Admin)"]
    UI["ui-fut (FutCard, Modal 3D, BottomNav)"]
    CORE["core-domain (FutStore, bonus, progression, balancer, image-resize)"]
    API_DB["api-backend: /api/db"]
    API_MAIL["api-backend: /api/notifications/send"]
    API_CRON["api-backend: /api/cron/keep-alive"]
  end

  subgraph Externos["Servicios gestionados"]
    PG[("db-supabase: PostgreSQL")]
    ST[("db-supabase: Storage avatars")]
    SMTP["Gmail SMTP (Nodemailer)"]
  end

  JUG -->|"HTTPS"| PUB
  ADM -->|"HTTPS"| WEBADM
  PUB --> UI
  WEBADM --> UI
  PUB --> CORE
  WEBADM --> CORE
  UI --> CORE

  CORE -->|"JSON HTTP (GET/POST)"| API_DB
  CORE -->|"JSON HTTP (POST)"| API_MAIL
  CRON -->|"HTTPS GET + Bearer CRON_SECRET"| API_CRON

  API_DB -->|"Supabase JS (service_role)"| PG
  API_DB -->|"Supabase Storage API"| ST
  API_CRON -->|"SELECT id LIMIT 1"| PG
  API_MAIL -->|"SMTP TLS"| SMTP
```

## Roles del sistema
- **Visitante anónimo:** consulta convocatorias abiertas, álbum de cartas, 6 rankings completos (con modal «Ver más» para toda la plantilla), galería histórica de cartas especiales (`special_cards`: IF/TOTW, TOTY/TOTS, Leyenda) e historial de partidos.
- **Jugador registrado:** gestiona su perfil y foto, se apunta por estricto orden de llegada a cualquier equipo (hasta alcanzar el cupo global `max_players`; a partir de ahí entra automáticamente en `match_waitlist` con timestamp de servidor `HH:mm:ss` y autopromoción + email si queda vacante), cambia de equipo o se desapunta antes del inicio, y emite voto MVP (sin autovoto) durante la ventana de 7 días tras el inicio del partido.
- **Administrador:** crea/edita/elimina jugadores y cartas (medias 1–99, rarezas especiales con archivado en `special_cards` y envío automático de correo con usuario + contraseña aleatoria al dar de alta o regenerar acceso), crea convocatorias abiertas o partidos ya jugados (con votaciones abiertas), gestiona equipos y sustituciones 1x1 (`Titular ↔ Reserva` respetando siempre `max_players`) en cualquier fase desde móvil, registra goles/asistencias y goles de invitados sin carta («goles de gatos», `guest_goals_a`/`b`), y es el único que cierra manualmente los partidos para archivarlos en Rankings y generar el snapshot histórico de la carta IF.

## Decisiones y deuda técnica conocida
- **Progresión y estado de forma:** documentado en [`ADR-001`](../../decisions/ADR-001-progresion-y-bonus-rendimiento.md).
- **Orden de llegada, control de concurrencia (`FOR UPDATE`) y lista de espera:** documentado en [`ADR-002`](../../decisions/ADR-002-orden-llegada-y-lista-espera.md).
- **Flujo "Partido Jugado" sin cierre automático, sustitución 1x1 de reservas y diseño Mobile-First:** documentado en [`ADR-003`](../../decisions/ADR-003-partido-jugado-sustitucion-y-mobile-first.md).
- **Deuda técnica de seguridad (aparcada — Bloque 2):**
  1. `POST /api/db` y `POST /api/notifications/send` operan sin autenticación de servidor; las credenciales admin actuales viven en cliente (`src/lib/store.tsx`).
  2. `players.password` se almacena en texto plano y la policy `Public read players` (`FOR SELECT USING (true)`) expone las columnas de `players` vía `anon` key.
  3. `GET /api/db` devuelve `subscribers` y `players.email` al cliente público.
- **Deuda funcional menor:** `match_ratings` existe en `supabase/schema.sql` pero no se consume en la versión actual (solo se usan votos MVP y estadísticas de goles/asistencias/victorias); `addSubscriber` solo actualiza estado local.
