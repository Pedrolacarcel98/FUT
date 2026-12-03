-- Migración idempotente: Sustitución atómica Titular <-> Reserva, cupo estricto y edición Admin post-partido

-- 1. Actualizar join_match_atomic:
--    - El cupo max_players es estricto SIEMPRE (también para Admin).
--    - El Admin puede operar aunque haya pasado match_date o en cualquier fase.
--    - Si ya pasó match_date (Partido Jugado) y el cupo está lleno, no mete en lista de espera sino que indica usar Sustituir.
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
  v_is_signup_open BOOLEAN;
BEGIN
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Partido no encontrado.');
  END IF;

  v_is_signup_open := (v_match.status = 'scheduled' AND clock_timestamp() < v_match.match_date);

  IF NOT p_is_admin THEN
    IF NOT v_is_signup_open THEN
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

      -- Recalcular marcador si el jugador cambiado tenía goles anotados
      IF v_existing_mp.goals > 0 THEN
        UPDATE matches m
        SET
          score_a = COALESCE((SELECT SUM(goals)::INT FROM match_players WHERE match_id = p_match_id AND team = 'A'), 0),
          score_b = COALESCE((SELECT SUM(goals)::INT FROM match_players WHERE match_id = p_match_id AND team = 'B'), 0)
        WHERE m.id = p_match_id;
      END IF;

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

  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (WHERE team = 'A')::INT,
    COUNT(*) FILTER (WHERE team = 'B')::INT
  INTO v_count, v_count_a, v_count_b
  FROM match_players
  WHERE match_id = p_match_id;

  v_max := COALESCE(v_match.max_players, 14);

  -- Si el Admin pidió explícitamente meter en Lista de Espera (p_team IS NULL en Admin con partido lleno) o hay hueco < v_max:
  IF v_count < v_max AND (NOT p_is_admin OR p_team IS NOT NULL) THEN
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

  -- Cupo completo (>= max_players):
  -- Si es Admin intentando añadir a Equipo A/B (p_team IN ('A','B')), bloquear estrictamente e indicar Sustituir
  IF p_is_admin AND p_team IN ('A', 'B') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', format('Cupo completo (%s/%s). Usa "Sustituir" en un titular para cambiarlo por un reserva.', v_count, v_max)
    );
  END IF;

  -- Si el partido ya empezó y no es convocatoria abierta, no abrir nueva cola
  IF NOT v_is_signup_open AND NOT p_is_admin THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'El partido ya ha comenzado y la convocatoria está cerrada.'
    );
  END IF;

  -- Entra en Lista de Espera por estricto orden de llegada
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

-- 2. Actualizar leave_match_atomic:
--    - Admin puede quitar jugadores en cualquier fase.
--    - Solo autopromociona de la Lista de Espera si el partido aún está en Convocatoria Abierta
--      (antes de match_date y status = 'scheduled'), evitando colar suplentes al editar un partido ya jugado.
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
  v_is_signup_open BOOLEAN;
BEGIN
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Partido no encontrado.');
  END IF;

  v_is_signup_open := (v_match.status = 'scheduled' AND clock_timestamp() < v_match.match_date);

  IF NOT p_is_admin AND NOT v_is_signup_open THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'La convocatoria se cerró al alcanzar la hora del partido.'
    );
  END IF;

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

  -- Si el jugador eliminado tenía goles, reajustar marcador del partido
  IF v_deleted_mp.goals > 0 THEN
    UPDATE matches m
    SET
      score_a = COALESCE((SELECT SUM(goals)::INT FROM match_players WHERE match_id = p_match_id AND team = 'A'), 0),
      score_b = COALESCE((SELECT SUM(goals)::INT FROM match_players WHERE match_id = p_match_id AND team = 'B'), 0)
    WHERE m.id = p_match_id;
  END IF;

  SELECT COUNT(*)::INT INTO v_count
  FROM match_players
  WHERE match_id = p_match_id;

  v_max := COALESCE(v_match.max_players, 14);

  -- Autopromoción SOLO durante Convocatoria Abierta (antes de la hora del partido)
  IF v_is_signup_open AND v_count < v_max THEN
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

-- 3. Nueva RPC Atómica: Sustituir un titular por un reserva (de Lista de Espera o del club) manteniendo cupo exacto
CREATE OR REPLACE FUNCTION admin_replace_match_player(
  p_match_id UUID,
  p_out_player_id UUID,
  p_in_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
  v_out_mp match_players%ROWTYPE;
  v_in_mp match_players%ROWTYPE;
  v_score_a INT;
  v_score_b INT;
BEGIN
  IF p_out_player_id = p_in_player_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El jugador entrante y saliente son el mismo.');
  END IF;

  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Partido no encontrado.');
  END IF;

  SELECT * INTO v_out_mp
  FROM match_players
  WHERE match_id = p_match_id AND player_id = p_out_player_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El jugador a sustituir ya no está entre los titulares.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM match_players
    WHERE match_id = p_match_id AND player_id = p_in_player_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El jugador reserva elegido ya está convocado en este partido.');
  END IF;

  -- Si el reserva estaba en la lista de espera de este partido, sacarlo de la cola
  DELETE FROM match_waitlist
  WHERE match_id = p_match_id AND player_id = p_in_player_id;

  -- Reemplazo 1 por 1 en el mismo equipo (el total de titulares no varía jamás)
  DELETE FROM match_players
  WHERE id = v_out_mp.id;

  INSERT INTO match_players (match_id, player_id, team, goals, assists, joined_at)
  VALUES (p_match_id, p_in_player_id, v_out_mp.team, 0, 0, clock_timestamp())
  RETURNING * INTO v_in_mp;

  -- Si el titular saliente tenía goles anotados, recalcular marcador
  SELECT
    COALESCE(SUM(goals) FILTER (WHERE team = 'A'), 0)::INT,
    COALESCE(SUM(goals) FILTER (WHERE team = 'B'), 0)::INT
  INTO v_score_a, v_score_b
  FROM match_players
  WHERE match_id = p_match_id;

  IF v_out_mp.goals > 0 THEN
    UPDATE matches
    SET score_a = v_score_a, score_b = v_score_b
    WHERE id = p_match_id;
  ELSE
    v_score_a := v_match.score_a;
    v_score_b := v_match.score_b;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'outcome', 'replaced',
    'out_player_id', p_out_player_id,
    'match_player', to_jsonb(v_in_mp),
    'score_a', v_score_a,
    'score_b', v_score_b
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION join_match_atomic(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION leave_match_atomic(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION admin_replace_match_player(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION join_match_atomic(UUID, UUID, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION leave_match_atomic(UUID, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION admin_replace_match_player(UUID, UUID, UUID) TO service_role;

NOTIFY pgrst, 'reload schema';
