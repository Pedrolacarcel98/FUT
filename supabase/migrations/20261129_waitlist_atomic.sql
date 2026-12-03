-- Migración idempotente: Orden de llegada + Lista de Espera + Bloqueo transaccional (FOR UPDATE)
-- Ejecutar en el SQL Editor de Supabase.

-- 1. Timestamp de inscripción en convocados titulares
ALTER TABLE match_players
  ADD COLUMN IF NOT EXISTS joined_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();

-- 2. Tabla de Lista de Espera (ordenada estrictamente por llegada + secuencia monótona)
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

CREATE INDEX IF NOT EXISTS idx_match_waitlist_player_id
  ON match_waitlist (player_id);

ALTER TABLE match_waitlist ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'match_waitlist'
      AND policyname = 'Public read match_waitlist'
  ) THEN
    CREATE POLICY "Public read match_waitlist"
      ON match_waitlist FOR SELECT USING (true);
  END IF;
END $$;

GRANT ALL ON TABLE match_waitlist TO service_role;
GRANT SELECT ON TABLE match_waitlist TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 3. RPC Atómica: Apuntarse / Cambiar de equipo / Entrar en Lista de Espera
CREATE OR REPLACE FUNCTION join_match_atomic(
  p_match_id UUID,
  p_player_id UUID,
  p_team TEXT DEFAULT NULL,
  p_is_admin BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
  v_existing_mp match_players%ROWTYPE;
  v_new_mp match_players%ROWTYPE;
  v_wl match_waitlist%ROWTYPE;
  v_count INT;
  v_count_a INT;
  v_count_b INT;
  v_max INT;
  v_assigned_team TEXT;
  v_pos INT;
BEGIN
  -- Bloqueo exclusivo de fila sobre el partido: serializa peticiones concurrentes
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Partido no encontrado.');
  END IF;

  IF v_match.status = 'finished' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este partido ya ha finalizado.');
  END IF;

  IF NOT p_is_admin THEN
    IF v_match.status <> 'scheduled' OR clock_timestamp() >= v_match.match_date THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'La convocatoria se cerró al alcanzar la hora del partido.'
      );
    END IF;
  END IF;

  -- Si el jugador YA está entre los titulares convocados, permitir cambio de equipo libremente
  SELECT * INTO v_existing_mp
  FROM match_players
  WHERE match_id = p_match_id AND player_id = p_player_id;

  IF FOUND THEN
    IF p_team IN ('A', 'B') AND v_existing_mp.team <> p_team THEN
      UPDATE match_players
      SET team = p_team
      WHERE id = v_existing_mp.id
      RETURNING * INTO v_existing_mp;

      RETURN jsonb_build_object(
        'ok', true,
        'outcome', 'switched',
        'match_player', to_jsonb(v_existing_mp)
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'outcome', 'already_joined',
      'match_player', to_jsonb(v_existing_mp)
    );
  END IF;

  -- Contar convocados actuales bajo el lock
  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (WHERE team = 'A')::INT,
    COUNT(*) FILTER (WHERE team = 'B')::INT
  INTO v_count, v_count_a, v_count_b
  FROM match_players
  WHERE match_id = p_match_id;

  v_max := COALESCE(v_match.max_players, 14);

  -- Hay plaza disponible (< max_players): entra directo como titular
  IF v_count < v_max THEN
    DELETE FROM match_waitlist
    WHERE match_id = p_match_id AND player_id = p_player_id;

    IF p_team IN ('A', 'B') THEN
      v_assigned_team := p_team;
    ELSE
      v_assigned_team := CASE WHEN v_count_a <= v_count_b THEN 'A' ELSE 'B' END;
    END IF;

    INSERT INTO match_players (match_id, player_id, team, goals, assists, joined_at)
    VALUES (p_match_id, p_player_id, v_assigned_team, 0, 0, clock_timestamp())
    RETURNING * INTO v_new_mp;

    RETURN jsonb_build_object(
      'ok', true,
      'outcome', 'joined',
      'match_player', to_jsonb(v_new_mp)
    );
  END IF;

  -- Cupo completo (>= max_players): entra en Lista de Espera por estricto orden de llegada
  SELECT * INTO v_wl
  FROM match_waitlist
  WHERE match_id = p_match_id AND player_id = p_player_id;

  IF NOT FOUND THEN
    INSERT INTO match_waitlist (match_id, player_id, joined_at)
    VALUES (p_match_id, p_player_id, clock_timestamp())
    RETURNING * INTO v_wl;
  END IF;

  SELECT COUNT(*)::INT INTO v_pos
  FROM match_waitlist
  WHERE match_id = p_match_id
    AND (
      joined_at < v_wl.joined_at
      OR (joined_at = v_wl.joined_at AND seq <= v_wl.seq)
    );

  RETURN jsonb_build_object(
    'ok', true,
    'outcome', 'waitlisted',
    'queue_position', v_pos,
    'waitlist_entry', to_jsonb(v_wl)
  );
END;
$$;

-- 4. RPC Atómica: Desapuntarse / Quitar jugador + Autopromoción inmediata del #1 de la cola
CREATE OR REPLACE FUNCTION leave_match_atomic(
  p_match_id UUID,
  p_player_id UUID,
  p_is_admin BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
  v_deleted_wl match_waitlist%ROWTYPE;
  v_deleted_mp match_players%ROWTYPE;
  v_next_wl match_waitlist%ROWTYPE;
  v_promoted_mp match_players%ROWTYPE;
  v_count INT;
  v_max INT;
BEGIN
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Partido no encontrado.');
  END IF;

  IF NOT p_is_admin THEN
    IF v_match.status <> 'scheduled' OR clock_timestamp() >= v_match.match_date THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'La convocatoria se cerró al alcanzar la hora del partido.'
      );
    END IF;
  END IF;

  -- Si estaba en la lista de espera, simplemente sale de la cola
  DELETE FROM match_waitlist
  WHERE match_id = p_match_id AND player_id = p_player_id
  RETURNING * INTO v_deleted_wl;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'outcome', 'left_waitlist',
      'removed_waitlist_id', v_deleted_wl.id,
      'promoted', '[]'::jsonb
    );
  END IF;

  -- Si estaba entre los titulares convocados, borrarlo y promocionar al #1 de la cola si hay hueco
  DELETE FROM match_players
  WHERE match_id = p_match_id AND player_id = p_player_id
  RETURNING * INTO v_deleted_mp;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'outcome', 'not_enrolled',
      'promoted', '[]'::jsonb
    );
  END IF;

  SELECT COUNT(*)::INT INTO v_count
  FROM match_players
  WHERE match_id = p_match_id;

  v_max := COALESCE(v_match.max_players, 14);

  IF v_match.status <> 'finished'
     AND (p_is_admin OR clock_timestamp() < v_match.match_date)
     AND v_count < v_max THEN
    SELECT * INTO v_next_wl
    FROM match_waitlist
    WHERE match_id = p_match_id
    ORDER BY joined_at ASC, seq ASC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      DELETE FROM match_waitlist WHERE id = v_next_wl.id;

      INSERT INTO match_players (match_id, player_id, team, goals, assists, joined_at)
      VALUES (p_match_id, v_next_wl.player_id, v_deleted_mp.team, 0, 0, clock_timestamp())
      RETURNING * INTO v_promoted_mp;

      RETURN jsonb_build_object(
        'ok', true,
        'outcome', 'left_match',
        'promoted', jsonb_build_array(
          jsonb_build_object(
            'match_player', to_jsonb(v_promoted_mp),
            'removed_waitlist_id', v_next_wl.id,
            'player_id', v_next_wl.player_id,
            'team', v_promoted_mp.team
          )
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'outcome', 'left_match',
    'promoted', '[]'::jsonb
  );
END;
$$;

-- 5. RPC Atómica: Rellenar plazas libres desde Lista de Espera (al ampliar max_players en Admin)
CREATE OR REPLACE FUNCTION promote_waitlist_slots_atomic(
  p_match_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
  v_next_wl match_waitlist%ROWTYPE;
  v_promoted_mp match_players%ROWTYPE;
  v_count INT;
  v_count_a INT;
  v_count_b INT;
  v_max INT;
  v_team TEXT;
  v_promoted JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND OR v_match.status = 'finished' THEN
    RETURN jsonb_build_object('ok', true, 'promoted', '[]'::jsonb);
  END IF;

  v_max := COALESCE(v_match.max_players, 14);

  LOOP
    SELECT
      COUNT(*)::INT,
      COUNT(*) FILTER (WHERE team = 'A')::INT,
      COUNT(*) FILTER (WHERE team = 'B')::INT
    INTO v_count, v_count_a, v_count_b
    FROM match_players
    WHERE match_id = p_match_id;

    EXIT WHEN v_count >= v_max;

    SELECT * INTO v_next_wl
    FROM match_waitlist
    WHERE match_id = p_match_id
    ORDER BY joined_at ASC, seq ASC
    LIMIT 1
    FOR UPDATE;

    EXIT WHEN NOT FOUND;

    DELETE FROM match_waitlist WHERE id = v_next_wl.id;

    v_team := CASE WHEN v_count_a <= v_count_b THEN 'A' ELSE 'B' END;

    INSERT INTO match_players (match_id, player_id, team, goals, assists, joined_at)
    VALUES (p_match_id, v_next_wl.player_id, v_team, 0, 0, clock_timestamp())
    RETURNING * INTO v_promoted_mp;

    v_promoted := v_promoted || jsonb_build_array(
      jsonb_build_object(
        'match_player', to_jsonb(v_promoted_mp),
        'removed_waitlist_id', v_next_wl.id,
        'player_id', v_next_wl.player_id,
        'team', v_team
      )
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'promoted', v_promoted);
END;
$$;

-- 6. Restringir ejecución directa de RPCs SECURITY DEFINER solo a service_role (Next.js /api/db)
REVOKE EXECUTE ON FUNCTION join_match_atomic(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION leave_match_atomic(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION promote_waitlist_slots_atomic(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION join_match_atomic(UUID, UUID, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION leave_match_atomic(UUID, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION promote_waitlist_slots_atomic(UUID) TO service_role;

NOTIFY pgrst, 'reload schema';
