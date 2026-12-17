-- Esquema SQL oficial para FUT Pachangas (Supabase PostgreSQL)
-- Incluye registro de jugadores (Silver 70 inicial) y valoraciones post-partido.
-- Ejecutar en el SQL Editor de Supabase y crear el bucket público "avatars" en Storage.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Tabla de Jugadores
CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT UNIQUE,
  password TEXT,
  role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin')),
  notify_emails BOOLEAN NOT NULL DEFAULT TRUE,
  last_delta INT NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar_url TEXT,
  position TEXT NOT NULL DEFAULT 'MED', -- POR, DEF, MED, DEL
  card_tier TEXT NOT NULL DEFAULT 'silver', -- bronze, silver, gold, totw, icon, tots
  playstyles TEXT[] DEFAULT '{}',
  pace INT NOT NULL DEFAULT 70 CHECK (pace BETWEEN 1 AND 99),
  shooting INT NOT NULL DEFAULT 70 CHECK (shooting BETWEEN 1 AND 99),
  passing INT NOT NULL DEFAULT 70 CHECK (passing BETWEEN 1 AND 99),
  dribbling INT NOT NULL DEFAULT 70 CHECK (dribbling BETWEEN 1 AND 99),
  defending INT NOT NULL DEFAULT 70 CHECK (defending BETWEEN 1 AND 99),
  physical INT NOT NULL DEFAULT 70 CHECK (physical BETWEEN 1 AND 99),
  performance_bonus INT NOT NULL DEFAULT 0 CHECK (performance_bonus BETWEEN -15 AND 25),
  overall INT GENERATED ALWAYS AS (
    GREATEST(1, LEAST(99, ((pace + shooting + passing + dribbling + defending + physical) / 6) + performance_bonus))
  ) STORED,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Tabla de Partidos
CREATE TABLE IF NOT EXISTS matches (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_date TIMESTAMPTZ NOT NULL,
  location TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled', -- scheduled (abierto hasta match_date), voting_open, finished
  max_players INT NOT NULL DEFAULT 14,
  team_a_name TEXT DEFAULT 'Equipo Claro',
  team_b_name TEXT DEFAULT 'Equipo Oscuro',
  team_a_color TEXT DEFAULT 'white',
  team_b_color TEXT DEFAULT 'black',
  score_a INT DEFAULT 0,
  score_b INT DEFAULT 0,
  guest_goals_a INT NOT NULL DEFAULT 0 CHECK (guest_goals_a >= 0),
  guest_goals_b INT NOT NULL DEFAULT 0 CHECK (guest_goals_b >= 0),
  mvp_player_id UUID REFERENCES players(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Alineaciones, Convocatorias y Goles por Partido
CREATE TABLE IF NOT EXISTS match_players (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
  player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  team TEXT NOT NULL CHECK (team IN ('A', 'B')),
  goals INT NOT NULL DEFAULT 0,
  assists INT NOT NULL DEFAULT 0,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(match_id, player_id)
);

-- 3b. Lista de Espera por Estricto Orden de Llegada
CREATE TABLE IF NOT EXISTS match_waitlist (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_id UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  seq BIGSERIAL NOT NULL,
  UNIQUE(match_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_match_waitlist_order
  ON match_waitlist (match_id, joined_at ASC, seq ASC);

-- 4. Votaciones MVP Post-Partido
CREATE TABLE IF NOT EXISTS match_votes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
  voter_fingerprint TEXT NOT NULL,
  voter_player_id UUID REFERENCES players(id) ON DELETE SET NULL,
  mvp_vote_player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(match_id, voter_fingerprint)
);

-- 5. Valoraciones 1-10 entre Jugadores por Partido (sin autovotos)
CREATE TABLE IF NOT EXISTS match_ratings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
  rater_player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  target_player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  score INT NOT NULL CHECK (score BETWEEN 1 AND 10),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(match_id, rater_player_id, target_player_id),
  CHECK (rater_player_id <> target_player_id)
);

-- 6. Historial de Evolución de Media por Jugador
CREATE TABLE IF NOT EXISTS player_rating_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
  previous_overall INT NOT NULL,
  new_overall INT NOT NULL,
  delta INT NOT NULL,
  previous_tier TEXT NOT NULL,
  new_tier TEXT NOT NULL,
  avg_match_score NUMERIC(3,1) NOT NULL DEFAULT 0,
  reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Suscriptores de Notificaciones por Correo
CREATE TABLE IF NOT EXISTS subscribers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email TEXT UNIQUE NOT NULL,
  player_id UUID REFERENCES players(id) ON DELETE SET NULL,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Galería Histórica de Cartas Especiales (Foto Fija: IF/TOTW, TOTY/TOTS, ICON/Leyenda)
CREATE TABLE IF NOT EXISTS special_cards (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  match_id UUID REFERENCES matches(id) ON DELETE SET NULL,
  card_tier TEXT NOT NULL CHECK (card_tier IN ('totw', 'tots', 'icon')),
  edition_label TEXT NOT NULL,
  overall_snapshot INT NOT NULL CHECK (overall_snapshot BETWEEN 1 AND 99),
  name_snapshot TEXT NOT NULL,
  nickname_snapshot TEXT NOT NULL,
  position_snapshot TEXT NOT NULL DEFAULT 'MED',
  avatar_url_snapshot TEXT,
  pace INT NOT NULL CHECK (pace BETWEEN 1 AND 99),
  shooting INT NOT NULL CHECK (shooting BETWEEN 1 AND 99),
  passing INT NOT NULL CHECK (passing BETWEEN 1 AND 99),
  dribbling INT NOT NULL CHECK (dribbling BETWEEN 1 AND 99),
  defending INT NOT NULL CHECK (defending BETWEEN 1 AND 99),
  physical INT NOT NULL CHECK (physical BETWEEN 1 AND 99),
  playstyles TEXT[] NOT NULL DEFAULT '{}',
  reason TEXT,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_special_cards_awarded_at
  ON special_cards (awarded_at DESC);
CREATE INDEX IF NOT EXISTS idx_special_cards_player_id
  ON special_cards (player_id);
CREATE INDEX IF NOT EXISTS idx_special_cards_match_id
  ON special_cards (match_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_special_cards_match_player_tier
  ON special_cards (match_id, player_id, card_tier)
  WHERE match_id IS NOT NULL;

-- Habilitar RLS
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_rating_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE special_cards ENABLE ROW LEVEL SECURITY;

-- Lectura pública
CREATE POLICY "Public read players" ON players FOR SELECT USING (true);
CREATE POLICY "Public read matches" ON matches FOR SELECT USING (true);
CREATE POLICY "Public read match_players" ON match_players FOR SELECT USING (true);
CREATE POLICY "Public read match_waitlist" ON match_waitlist FOR SELECT USING (true);
CREATE POLICY "Public read match_votes" ON match_votes FOR SELECT USING (true);
CREATE POLICY "Public read match_ratings" ON match_ratings FOR SELECT USING (true);
CREATE POLICY "Public read rating_history" ON player_rating_history FOR SELECT USING (true);
CREATE POLICY "Public read special_cards" ON special_cards FOR SELECT USING (true);

-- Registro y actualización de perfil propio
CREATE POLICY "Users insert own player" ON players FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own profile" ON players FOR UPDATE USING (auth.uid() = user_id);

-- Votaciones y valoraciones
CREATE POLICY "Public insert match_votes" ON match_votes FOR INSERT WITH CHECK (true);
CREATE POLICY "Auth insert match_ratings" ON match_ratings FOR INSERT WITH CHECK (auth.role() = 'authenticated');
CREATE POLICY "Public insert subscribers" ON subscribers FOR INSERT WITH CHECK (true);

-- Migraciones idempotentes y permisos para service_role (Next.js API Routes)
ALTER TABLE players ADD COLUMN IF NOT EXISTS password TEXT;
ALTER TABLE player_rating_history ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS guest_goals_a INT NOT NULL DEFAULT 0 CHECK (guest_goals_a >= 0);
ALTER TABLE matches ADD COLUMN IF NOT EXISTS guest_goals_b INT NOT NULL DEFAULT 0 CHECK (guest_goals_b >= 0);
ALTER TABLE players DROP CONSTRAINT IF EXISTS players_performance_bonus_check;
ALTER TABLE players ADD CONSTRAINT players_performance_bonus_check CHECK (performance_bonus BETWEEN -15 AND 25);
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated;

-- Nota: Ejecutar también supabase/migrations/20261129_waitlist_atomic.sql para instalar
-- las funciones RPC transaccionales join_match_atomic, leave_match_atomic y promote_waitlist_slots_atomic.
