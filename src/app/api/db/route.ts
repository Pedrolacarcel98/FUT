import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  getSupabaseAdmin,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import {
  isMailerConfigured,
  sendAdminCredentialsEmail,
  sendWaitlistPromotedEmail,
} from "@/lib/mailer";
import {
  isDeliverableEmail,
  isValidEmail,
} from "@/lib/validation";
import { computeOverall, type Player } from "@/types/fut";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function generateRandomPassword(length = 8): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

async function maybeUploadAvatar(
  avatarUrl: string | null | undefined,
  playerId: string
): Promise<string | null> {
  if (!avatarUrl) return null;
  if (!avatarUrl.startsWith("data:image/")) return avatarUrl;

  try {
    const match = avatarUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return avatarUrl;
    const contentType = match[1];
    const ext = contentType.split("/")[1]?.replace("jpeg", "jpg") || "png";
    const buffer = Buffer.from(match[2], "base64");
    const path = `${playerId}-${Date.now()}.${ext}`;

    const supabase = getSupabaseAdmin();
    const { error } = await supabase.storage
      .from("avatars")
      .upload(path, buffer, { contentType, upsert: true });

    if (error) {
      console.warn("Avatar upload fallback to inline data URL:", error.message);
      return avatarUrl;
    }

    const { data } = supabase.storage.from("avatars").getPublicUrl(path);
    return data.publicUrl;
  } catch {
    return avatarUrl;
  }
}

interface PromotedRecord {
  player_id: string;
  team: "A" | "B";
  removed_waitlist_id?: string;
  match_player?: Record<string, unknown>;
}

function isMissingRelationOrRpc(msg?: string | null, code?: string | null): boolean {
  const m = (msg ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST202" ||
    code === "PGRST205" ||
    m.includes("match_waitlist") ||
    m.includes("could not find the function") ||
    m.includes("does not exist")
  );
}

async function notifyPromotedPlayers(
  matchId: string,
  promoted: PromotedRecord[]
): Promise<void> {
  if (!promoted.length || !isMailerConfigured()) return;
  try {
    const supabase = getSupabaseAdmin();
    const playerIds = promoted.map((p) => p.player_id);
    const [{ data: matchRow }, { data: playerRows }] = await Promise.all([
      supabase
        .from("matches")
        .select("match_date, location, team_a_name, team_b_name")
        .eq("id", matchId)
        .maybeSingle(),
      supabase
        .from("players")
        .select("id, nickname, email, notify_emails")
        .in("id", playerIds),
    ]);
    if (!matchRow || !playerRows) return;

    const playerById = new Map(
      playerRows.map((r: Record<string, unknown>) => [String(r.id), r])
    );

    await Promise.all(
      promoted.map(async (item) => {
        const pl = playerById.get(item.player_id);
        if (!pl || pl.notify_emails === false) return;
        const email = typeof pl.email === "string" ? pl.email : "";
        if (!isDeliverableEmail(email)) return;
        const assignedTeamName =
          item.team === "B"
            ? String(matchRow.team_b_name || "Equipo Oscuro")
            : String(matchRow.team_a_name || "Equipo Claro");
        try {
          await sendWaitlistPromotedEmail({
            to: email,
            nickname: String(pl.nickname || "JUGADOR"),
            matchDate: String(matchRow.match_date),
            location: String(matchRow.location || "Campo por confirmar"),
            teamAName: String(matchRow.team_a_name || "Equipo Claro"),
            teamBName: String(matchRow.team_b_name || "Equipo Oscuro"),
            assignedTeamName,
          });
        } catch (err) {
          console.warn("Error enviando email de promoción desde lista de espera:", err);
        }
      })
    );
  } catch (err) {
    console.warn("Error preparando notificación de lista de espera:", err);
  }
}

export async function GET() {
  if (!isSupabaseServerConfigured()) {
    return NextResponse.json(
      { ok: false, configured: false, error: "Supabase no configurado." },
      { status: 200 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const [
      playersRes,
      matchesRes,
      matchPlayersRes,
      waitlistRes,
      votesRes,
      historyRes,
      subscribersRes,
      specialCardsRes,
    ] = await Promise.all([
      supabase.from("players").select("*").order("created_at", { ascending: false }),
      supabase.from("matches").select("*").order("match_date", { ascending: false }),
      supabase.from("match_players").select("*"),
      supabase
        .from("match_waitlist")
        .select("*")
        .order("joined_at", { ascending: true })
        .order("seq", { ascending: true }),
      supabase.from("match_votes").select("*"),
      supabase
        .from("player_rating_history")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("subscribers")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("special_cards")
        .select("*")
        .order("awarded_at", { ascending: false }),
    ]);

    const firstError =
      playersRes.error ||
      matchesRes.error ||
      matchPlayersRes.error ||
      votesRes.error ||
      historyRes.error ||
      subscribersRes.error ||
      (waitlistRes.error &&
      !isMissingRelationOrRpc(waitlistRes.error.message, waitlistRes.error.code)
        ? waitlistRes.error
        : null) ||
      (specialCardsRes.error &&
      !isMissingRelationOrRpc(
        specialCardsRes.error.message,
        specialCardsRes.error.code
      )
        ? specialCardsRes.error
        : null);

    if (firstError) {
      return NextResponse.json(
        { ok: false, configured: true, error: firstError.message },
        { status: 500 }
      );
    }

    // Strip password before returning to client
    const safePlayers = (playersRes.data ?? []).map((p: Record<string, unknown>) => {
      const rest = { ...p };
      delete rest.password;
      return rest;
    });

    return NextResponse.json({
      ok: true,
      configured: true,
      data: {
        players: safePlayers,
        matches: matchesRes.data ?? [],
        matchPlayers: matchPlayersRes.data ?? [],
        matchWaitlist: waitlistRes.error ? [] : (waitlistRes.data ?? []),
        votes: votesRes.data ?? [],
        ratingHistory: historyRes.data ?? [],
        subscribers: subscribersRes.data ?? [],
        specialCards: specialCardsRes.error ? [] : (specialCardsRes.data ?? []),
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : "Error cargando datos",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  if (!isSupabaseServerConfigured()) {
    return NextResponse.json(
      { ok: false, configured: false, error: "Supabase no configurado." },
      { status: 200 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const body = await req.json();
    const { action, payload } = body as {
      action: string;
      payload: Record<string, unknown>;
    };

    switch (action) {
      case "registerPlayer": {
        const p = payload.player as Player;
        const avatarUrl = await maybeUploadAvatar(p.avatar_url, p.id);
        const { error } = await supabase.from("players").insert({
          id: p.id,
          name: p.name,
          nickname: p.nickname,
          email: p.email ?? null,
          password: p.password ?? null,
          role: p.role ?? "player",
          notify_emails: p.notify_emails ?? true,
          last_delta: 0,
          avatar_url: avatarUrl,
          position: p.position,
          card_tier: p.card_tier,
          playstyles: p.playstyles ?? [],
          pace: p.pace,
          shooting: p.shooting,
          passing: p.passing,
          dribbling: p.dribbling,
          defending: p.defending,
          physical: p.physical,
          performance_bonus: 0,
        });
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        if (p.email && p.notify_emails !== false) {
          await supabase.from("subscribers").upsert(
            {
              email: p.email,
              player_id: p.id,
              is_active: true,
            },
            { onConflict: "email" }
          );
        }
        return NextResponse.json({ ok: true, avatar_url: avatarUrl });
      }

      case "loginPlayer": {
        const email = String(payload.email || "").trim().toLowerCase();
        const password = String(payload.password || "").trim();
        const { data, error } = await supabase
          .from("players")
          .select("*")
          .eq("email", email)
          .maybeSingle();

        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
        }
        if (!data) {
          return NextResponse.json(
            { ok: false, error: "No existe ninguna cuenta con ese correo electrónico." },
            { status: 401 }
          );
        }
        if ((data.password ?? "") !== password) {
          return NextResponse.json(
            { ok: false, error: "Contraseña incorrecta." },
            { status: 401 }
          );
        }
        const safe = { ...data };
        delete safe.password;
        return NextResponse.json({ ok: true, player: safe });
      }

      case "updateOwnProfile": {
        const playerId = String(payload.playerId);
        const avatarUrl = await maybeUploadAvatar(
          payload.avatar_url as string | null,
          playerId
        );
        const { error } = await supabase
          .from("players")
          .update({
            name: payload.name,
            nickname: payload.nickname,
            position: payload.position,
            avatar_url: avatarUrl,
            notify_emails: payload.notify_emails,
          })
          .eq("id", playerId);
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true, avatar_url: avatarUrl });
      }

      case "upsertPlayer": {
        const p = payload.player as Player;
        const generatePassword = Boolean(payload.generatePassword);
        const isPasswordReset = Boolean(payload.isPasswordReset);
        const cardPngDataUrl =
          typeof payload.cardPngDataUrl === "string"
            ? payload.cardPngDataUrl
            : null;

        const normalizedEmail = p.email
          ? String(p.email).trim().toLowerCase()
          : null;

        if (normalizedEmail && !isValidEmail(normalizedEmail)) {
          return NextResponse.json(
            { ok: false, error: "El formato del correo electrónico no es válido." },
            { status: 400 }
          );
        }

        if (normalizedEmail) {
          const { data: dup } = await supabase
            .from("players")
            .select("id, nickname")
            .eq("email", normalizedEmail)
            .neq("id", p.id)
            .maybeSingle();
          if (dup) {
            return NextResponse.json(
              {
                ok: false,
                error: `Ese correo ya está vinculado a la carta de ${dup.nickname}.`,
              },
              { status: 400 }
            );
          }
        }

        // Check if existing row had no password yet when assigning an email
        const { data: existingRow } = await supabase
          .from("players")
          .select("id, email, password")
          .eq("id", p.id)
          .maybeSingle();

        const needsNewPassword =
          Boolean(normalizedEmail) &&
          (generatePassword ||
            !existingRow ||
            !existingRow.password ||
            existingRow.email !== normalizedEmail);

        const plainPassword = needsNewPassword ? generateRandomPassword(8) : null;

        const avatarUrl = await maybeUploadAvatar(p.avatar_url, p.id);
        const row: Record<string, unknown> = {
          id: p.id,
          name: p.name,
          nickname: p.nickname,
          email: normalizedEmail,
          role: p.role ?? "player",
          notify_emails: p.notify_emails ?? true,
          last_delta: p.last_delta ?? 0,
          avatar_url: avatarUrl,
          position: p.position,
          card_tier: p.card_tier,
          playstyles: p.playstyles ?? [],
          pace: p.pace,
          shooting: p.shooting,
          passing: p.passing,
          dribbling: p.dribbling,
          defending: p.defending,
          physical: p.physical,
          performance_bonus: p.performance_bonus ?? 0,
        };
        if (plainPassword) {
          row.password = plainPassword;
        }

        const { error } = await supabase
          .from("players")
          .upsert(row, { onConflict: "id" });
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }

        if (normalizedEmail && p.notify_emails !== false) {
          await supabase.from("subscribers").upsert(
            {
              email: normalizedEmail,
              player_id: p.id,
              is_active: true,
            },
            { onConflict: "email" }
          );
        }

        // If Admin grants a special tier (TOTS/ICON) manually, archive a snapshot in special_cards if none exists yet
        let createdSpecialCard: Record<string, unknown> | null = null;
        if (p.card_tier === "tots" || p.card_tier === "icon") {
          try {
            const { data: existingSpecial } = await supabase
              .from("special_cards")
              .select("id")
              .eq("player_id", p.id)
              .eq("card_tier", p.card_tier)
              .limit(1)
              .maybeSingle();

            if (!existingSpecial) {
              const overall = computeOverall(p, p.performance_bonus ?? 0);
              const editionLabel =
                p.card_tier === "icon" ? "Leyenda · ICON" : "TOTY / TOTS";
              const reason =
                p.card_tier === "icon"
                  ? "Carta Leyenda / ICON del club"
                  : "Carta TOTY / TOTS del club";
              const { data: insertedCard } = await supabase
                .from("special_cards")
                .insert({
                  player_id: p.id,
                  match_id: null,
                  card_tier: p.card_tier,
                  edition_label: editionLabel,
                  overall_snapshot: overall,
                  name_snapshot: p.name,
                  nickname_snapshot: p.nickname,
                  position_snapshot: p.position,
                  avatar_url_snapshot: avatarUrl,
                  pace: p.pace,
                  shooting: p.shooting,
                  passing: p.passing,
                  dribbling: p.dribbling,
                  defending: p.defending,
                  physical: p.physical,
                  playstyles: p.playstyles ?? [],
                  reason,
                  awarded_at: new Date().toISOString(),
                })
                .select("*")
                .maybeSingle();
              if (insertedCard) {
                createdSpecialCard = insertedCard as Record<string, unknown>;
              }
            }
          } catch {
            // Non-blocking if special_cards table isn't migrated yet
          }
        }

        let emailSent = false;
        let emailWarning: string | undefined;
        if (plainPassword && normalizedEmail) {
          if (!isMailerConfigured()) {
            emailWarning =
              "Carta guardada, pero el servicio de correo no está configurado en el servidor.";
          } else if (!isDeliverableEmail(normalizedEmail)) {
            emailWarning =
              "Carta guardada (correo de prueba no entregable omitido).";
          } else {
            try {
              const overall = computeOverall(p, p.performance_bonus ?? 0);
              await sendAdminCredentialsEmail({
                to: normalizedEmail,
                name: p.name,
                nickname: p.nickname,
                position: p.position,
                overall,
                password: plainPassword,
                isPasswordReset: Boolean(existingRow && isPasswordReset),
                cardPngDataUrl,
              });
              emailSent = true;
            } catch (mailErr) {
              console.error("Error enviando credenciales de nueva carta:", mailErr);
              emailWarning =
                "La carta se guardó, pero falló el envío del correo con la contraseña.";
            }
          }
        }

        return NextResponse.json({
          ok: true,
          avatar_url: avatarUrl,
          email: normalizedEmail,
          credentialsGenerated: Boolean(plainPassword),
          emailSent,
          emailWarning,
          createdSpecialCard,
        });
      }

      case "deletePlayer": {
        const { error } = await supabase
          .from("players")
          .delete()
          .eq("id", String(payload.playerId));
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true });
      }

      case "createMatch": {
        const match = payload.match as Record<string, unknown>;
        const matchPlayers = (payload.matchPlayers ?? []) as Record<string, unknown>[];
        const { error: mErr } = await supabase.from("matches").insert({
          id: match.id,
          match_date: match.match_date,
          location: match.location,
          status: match.status,
          max_players: match.max_players ?? 14,
          team_a_name: match.team_a_name,
          team_b_name: match.team_b_name,
          team_a_color: match.team_a_color ?? "white",
          team_b_color: match.team_b_color ?? "black",
          score_a: 0,
          score_b: 0,
          mvp_player_id: null,
        });
        if (mErr) {
          return NextResponse.json({ ok: false, error: mErr.message }, { status: 400 });
        }
        if (matchPlayers.length > 0) {
          const { error: mpErr } = await supabase
            .from("match_players")
            .insert(matchPlayers);
          if (mpErr) {
            return NextResponse.json({ ok: false, error: mpErr.message }, { status: 400 });
          }
        }
        return NextResponse.json({ ok: true });
      }

      case "updateMatchDetails": {
        const matchId = String(payload.matchId);
        const { error } = await supabase
          .from("matches")
          .update({
            match_date: payload.match_date,
            location: payload.location,
            max_players: payload.max_players,
            team_a_name: payload.team_a_name,
            team_b_name: payload.team_b_name,
            team_a_color: payload.team_a_color,
            team_b_color: payload.team_b_color,
          })
          .eq("id", matchId);
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }

        // If max_players was increased and players are waiting in queue, auto-promote in FIFO order
        let promoted: PromotedRecord[] = [];
        const { data: promoRes, error: promoErr } = await supabase.rpc(
          "promote_waitlist_slots_atomic",
          { p_match_id: matchId }
        );
        if (!promoErr && promoRes && Array.isArray(promoRes.promoted)) {
          promoted = promoRes.promoted as PromotedRecord[];
          if (promoted.length > 0) {
            await notifyPromotedPlayers(matchId, promoted);
          }
        }
        return NextResponse.json({ ok: true, promoted });
      }

      case "deleteMatch": {
        const { error } = await supabase
          .from("matches")
          .delete()
          .eq("id", String(payload.matchId));
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true });
      }

      case "joinMatchAtomic": {
        const matchId = String(payload.matchId);
        const playerId = String(payload.playerId);
        const team =
          payload.team === "A" || payload.team === "B" ? payload.team : null;
        const isAdmin = Boolean(payload.isAdmin);

        const { data: rpcRes, error: rpcErr } = await supabase.rpc(
          "join_match_atomic",
          {
            p_match_id: matchId,
            p_player_id: playerId,
            p_team: team,
            p_is_admin: isAdmin,
          }
        );

        if (!rpcErr && rpcRes) {
          const parsed = rpcRes as Record<string, unknown>;
          if (parsed.ok === false) {
            return NextResponse.json(parsed, { status: 400 });
          }
          return NextResponse.json(parsed);
        }

        if (rpcErr && !isMissingRelationOrRpc(rpcErr.message, rpcErr.code)) {
          return NextResponse.json(
            { ok: false, error: rpcErr.message },
            { status: 400 }
          );
        }

        // Fallback pre-migration when SQL RPC hasn't been executed yet
        const [{ data: existingMp }, { data: matchRow }, { count: currentCount }] =
          await Promise.all([
            supabase
              .from("match_players")
              .select("*")
              .eq("match_id", matchId)
              .eq("player_id", playerId)
              .maybeSingle(),
            supabase
              .from("matches")
              .select("max_players, status, match_date")
              .eq("id", matchId)
              .maybeSingle(),
            supabase
              .from("match_players")
              .select("id", { count: "exact", head: true })
              .eq("match_id", matchId),
          ]);

        if (!matchRow) {
          return NextResponse.json(
            { ok: false, error: "Partido no encontrado." },
            { status: 404 }
          );
        }

        if (existingMp) {
          const nextTeam = team ?? existingMp.team;
          if (nextTeam !== existingMp.team) {
            const { data: updated, error: uErr } = await supabase
              .from("match_players")
              .update({ team: nextTeam })
              .eq("id", existingMp.id)
              .select("*")
              .single();
            if (uErr) {
              return NextResponse.json({ ok: false, error: uErr.message }, { status: 400 });
            }
            return NextResponse.json({
              ok: true,
              outcome: "switched",
              match_player: updated,
            });
          }
          return NextResponse.json({
            ok: true,
            outcome: "already_joined",
            match_player: existingMp,
          });
        }

        const maxPlayers = matchRow.max_players ?? 14;
        if ((currentCount ?? 0) >= maxPlayers) {
          return NextResponse.json(
            {
              ok: false,
              error: `CUPO CUBIERTO (${maxPlayers}/${maxPlayers}). Ejecuta la migración SQL en Supabase para activar la Lista de Espera.`,
            },
            { status: 400 }
          );
        }

        const assignedTeam = team ?? "A";
        const { data: inserted, error: iErr } = await supabase
          .from("match_players")
          .insert({
            match_id: matchId,
            player_id: playerId,
            team: assignedTeam,
            goals: 0,
            assists: 0,
          })
          .select("*")
          .single();

        if (iErr) {
          return NextResponse.json({ ok: false, error: iErr.message }, { status: 400 });
        }

        return NextResponse.json({
          ok: true,
          outcome: "joined",
          match_player: inserted,
        });
      }

      case "leaveMatchAtomic": {
        const matchId = String(payload.matchId);
        const playerId = String(payload.playerId);
        const isAdmin = Boolean(payload.isAdmin);

        const { data: rpcRes, error: rpcErr } = await supabase.rpc(
          "leave_match_atomic",
          {
            p_match_id: matchId,
            p_player_id: playerId,
            p_is_admin: isAdmin,
          }
        );

        if (!rpcErr && rpcRes) {
          const parsed = rpcRes as Record<string, unknown>;
          if (parsed.ok === false) {
            return NextResponse.json(parsed, { status: 400 });
          }
          const promoted = Array.isArray(parsed.promoted)
            ? (parsed.promoted as PromotedRecord[])
            : [];
          if (promoted.length > 0) {
            await notifyPromotedPlayers(matchId, promoted);
          }
          return NextResponse.json(parsed);
        }

        if (rpcErr && !isMissingRelationOrRpc(rpcErr.message, rpcErr.code)) {
          return NextResponse.json(
            { ok: false, error: rpcErr.message },
            { status: 400 }
          );
        }

        // Fallback pre-migration
        const { error: delErr } = await supabase
          .from("match_players")
          .delete()
          .eq("match_id", matchId)
          .eq("player_id", playerId);
        if (delErr) {
          return NextResponse.json({ ok: false, error: delErr.message }, { status: 400 });
        }
        return NextResponse.json({
          ok: true,
          outcome: "left_match",
          promoted: [],
        });
      }

      case "upsertMatchPlayer": {
        const mp = payload.matchPlayer as Record<string, unknown>;
        const matchId = String(mp.match_id);
        const playerId = String(mp.player_id);

        // Enforce max_players capacity when adding a new player (allow team switches)
        const [{ data: existingMp }, { data: matchRow }, { count: currentCount }] =
          await Promise.all([
            supabase
              .from("match_players")
              .select("id")
              .eq("match_id", matchId)
              .eq("player_id", playerId)
              .maybeSingle(),
            supabase
              .from("matches")
              .select("max_players")
              .eq("id", matchId)
              .maybeSingle(),
            supabase
              .from("match_players")
              .select("id", { count: "exact", head: true })
              .eq("match_id", matchId),
          ]);

        const maxPlayers = matchRow?.max_players ?? 14;
        if (!existingMp && (currentCount ?? 0) >= maxPlayers) {
          return NextResponse.json(
            {
              ok: false,
              error: `CUPO CUBIERTO: ya hay ${maxPlayers} jugadores apuntados.`,
            },
            { status: 400 }
          );
        }

        const { error } = await supabase
          .from("match_players")
          .upsert(mp, { onConflict: "match_id,player_id" });
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true });
      }

      case "removeMatchPlayer": {
        const { error } = await supabase
          .from("match_players")
          .delete()
          .eq("match_id", String(payload.matchId))
          .eq("player_id", String(payload.playerId));
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true });
      }

      case "updateMatchTeams": {
        const updates = (payload.updates ?? []) as {
          match_id: string;
          player_id: string;
          team: "A" | "B";
        }[];
        const touchedMatchIds = new Set<string>();
        for (const u of updates) {
          touchedMatchIds.add(u.match_id);
          await supabase
            .from("match_players")
            .update({ team: u.team })
            .eq("match_id", u.match_id)
            .eq("player_id", u.player_id);
        }
        // Recalculate team scores when players with goals switch sides (preserving guest goals)
        for (const mid of touchedMatchIds) {
          const [{ data: mps }, { data: mRow }] = await Promise.all([
            supabase
              .from("match_players")
              .select("team, goals")
              .eq("match_id", mid),
            supabase
              .from("matches")
              .select("guest_goals_a, guest_goals_b")
              .eq("id", mid)
              .maybeSingle(),
          ]);
          if (mps) {
            const guestA = Math.max(0, Number(mRow?.guest_goals_a ?? 0));
            const guestB = Math.max(0, Number(mRow?.guest_goals_b ?? 0));
            const totalPlayerGoals = mps.reduce(
              (acc: number, r: { goals?: number }) => acc + (r.goals ?? 0),
              0
            );
            if (totalPlayerGoals > 0 || guestA > 0 || guestB > 0) {
              const scoreA =
                mps
                  .filter((r: { team?: string }) => r.team === "A")
                  .reduce(
                    (acc: number, r: { goals?: number }) => acc + (r.goals ?? 0),
                    0
                  ) + guestA;
              const scoreB =
                mps
                  .filter((r: { team?: string }) => r.team === "B")
                  .reduce(
                    (acc: number, r: { goals?: number }) => acc + (r.goals ?? 0),
                    0
                  ) + guestB;
              await supabase
                .from("matches")
                .update({ score_a: scoreA, score_b: scoreB })
                .eq("id", mid);
            }
          }
        }
        return NextResponse.json({ ok: true });
      }

      case "replaceMatchPlayer": {
        const matchId = String(payload.matchId);
        const outPlayerId = String(payload.outPlayerId);
        const inPlayerId = String(payload.inPlayerId);

        const { data: rpcRes, error: rpcErr } = await supabase.rpc(
          "admin_replace_match_player",
          {
            p_match_id: matchId,
            p_out_player_id: outPlayerId,
            p_in_player_id: inPlayerId,
          }
        );

        if (rpcErr) {
          return NextResponse.json(
            { ok: false, error: rpcErr.message },
            { status: 400 }
          );
        }

        const parsed = (rpcRes ?? { ok: false }) as Record<string, unknown>;
        if (parsed.ok === false) {
          return NextResponse.json(parsed, { status: 400 });
        }
        return NextResponse.json(parsed);
      }

      case "reopenMatch": {
        const matchId = String(payload.matchId);
        const { error } = await supabase
          .from("matches")
          .update({ status: "voting_open" })
          .eq("id", matchId);
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true });
      }

      case "clearMatchVotes": {
        const matchId = String(payload.matchId);
        const { error } = await supabase
          .from("match_votes")
          .delete()
          .eq("match_id", matchId);
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        await supabase
          .from("matches")
          .update({ mvp_player_id: null })
          .eq("id", matchId);
        return NextResponse.json({ ok: true });
      }

      case "updateMatchScoreAndGoals": {
        const matchId = String(payload.matchId);
        const updateMatchRow: Record<string, unknown> = {
          score_a: payload.scoreA,
          score_b: payload.scoreB,
        };
        if (typeof payload.guestGoalsA === "number") {
          updateMatchRow.guest_goals_a = Math.max(0, Math.floor(payload.guestGoalsA));
        }
        if (typeof payload.guestGoalsB === "number") {
          updateMatchRow.guest_goals_b = Math.max(0, Math.floor(payload.guestGoalsB));
        }
        if (payload.markPlayed === true) {
          updateMatchRow.status = "voting_open";
        }
        const { error } = await supabase
          .from("matches")
          .update(updateMatchRow)
          .eq("id", matchId);
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        const goalsMap = (payload.playerGoals ?? {}) as Record<string, number>;
        const assistsMap = (payload.playerAssists ?? {}) as Record<string, number>;
        const playerIds = new Set([
          ...Object.keys(goalsMap),
          ...Object.keys(assistsMap),
        ]);
        for (const playerId of playerIds) {
          const updateData: Record<string, number> = {};
          if (playerId in goalsMap) {
            updateData.goals = Math.max(0, goalsMap[playerId]);
          }
          if (playerId in assistsMap) {
            updateData.assists = Math.max(0, assistsMap[playerId]);
          }
          if (Object.keys(updateData).length > 0) {
            await supabase
              .from("match_players")
              .update(updateData)
              .eq("match_id", matchId)
              .eq("player_id", playerId);
          }
        }
        return NextResponse.json({ ok: true });
      }

      case "castMvpVote": {
        const vote = payload.vote as Record<string, unknown>;
        const { error } = await supabase.from("match_votes").insert(vote);
        if (error) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        }
        return NextResponse.json({ ok: true });
      }

      case "closeMatch": {
        const matchId = String(payload.matchId);
        const winnerId = (payload.winnerId as string | null) ?? null;
        const updatedPlayers = (payload.updatedPlayers ?? []) as Player[];
        const historyEntries = (payload.historyEntries ?? []) as Record<
          string,
          unknown
        >[];

        const { error: mErr } = await supabase
          .from("matches")
          .update({ status: "finished", mvp_player_id: winnerId })
          .eq("id", matchId);
        if (mErr) {
          return NextResponse.json({ ok: false, error: mErr.message }, { status: 400 });
        }

        for (const p of updatedPlayers) {
          await supabase
            .from("players")
            .update({
              pace: p.pace,
              shooting: p.shooting,
              passing: p.passing,
              dribbling: p.dribbling,
              defending: p.defending,
              physical: p.physical,
              performance_bonus: p.performance_bonus ?? 0,
              card_tier: p.card_tier,
              playstyles: p.playstyles ?? [],
              last_delta: p.last_delta ?? 0,
            })
            .eq("id", p.id);
        }

        if (historyEntries.length > 0) {
          await supabase.from("player_rating_history").insert(
            historyEntries.map((h) => ({
              player_id: h.player_id,
              match_id: h.match_id,
              previous_overall: h.previous_overall,
              new_overall: h.new_overall,
              delta: h.delta,
              previous_tier: h.previous_tier,
              new_tier: h.new_tier,
              avg_match_score: h.avg_match_score ?? 0,
              reason: h.reason ?? null,
            }))
          );
        }

        const newSpecialCards = (payload.specialCards ?? []) as Record<
          string,
          unknown
        >[];
        const savedSpecialCards: Record<string, unknown>[] = [];
        if (newSpecialCards.length > 0) {
          for (const sc of newSpecialCards) {
            try {
              const matchIdVal =
                typeof sc.match_id === "string" && sc.match_id ? sc.match_id : null;
              const playerIdVal = String(sc.player_id);
              const tierVal = String(sc.card_tier);
              if (matchIdVal) {
                const { data: existing } = await supabase
                  .from("special_cards")
                  .select("*")
                  .eq("match_id", matchIdVal)
                  .eq("player_id", playerIdVal)
                  .eq("card_tier", tierVal)
                  .maybeSingle();
                if (existing) {
                  savedSpecialCards.push(existing as Record<string, unknown>);
                  continue;
                }
              }
              const { data: inserted } = await supabase
                .from("special_cards")
                .insert({
                  player_id: playerIdVal,
                  match_id: matchIdVal,
                  card_tier: tierVal,
                  edition_label: String(sc.edition_label ?? "IF"),
                  overall_snapshot: Number(sc.overall_snapshot ?? 70),
                  name_snapshot: String(sc.name_snapshot ?? ""),
                  nickname_snapshot: String(sc.nickname_snapshot ?? ""),
                  position_snapshot: String(sc.position_snapshot ?? "MED"),
                  avatar_url_snapshot:
                    typeof sc.avatar_url_snapshot === "string"
                      ? sc.avatar_url_snapshot
                      : null,
                  pace: Number(sc.pace ?? 70),
                  shooting: Number(sc.shooting ?? 70),
                  passing: Number(sc.passing ?? 70),
                  dribbling: Number(sc.dribbling ?? 70),
                  defending: Number(sc.defending ?? 70),
                  physical: Number(sc.physical ?? 70),
                  playstyles: Array.isArray(sc.playstyles) ? sc.playstyles : [],
                  reason: typeof sc.reason === "string" ? sc.reason : null,
                  awarded_at:
                    typeof sc.awarded_at === "string"
                      ? sc.awarded_at
                      : new Date().toISOString(),
                })
                .select("*")
                .maybeSingle();
              if (inserted) {
                savedSpecialCards.push(inserted as Record<string, unknown>);
              }
            } catch {
              // Non-blocking if special_cards table isn't migrated yet
            }
          }
        }

        return NextResponse.json({ ok: true, specialCards: savedSpecialCards });
      }

      default:
        return NextResponse.json(
          { ok: false, error: `Acción desconocida: ${action}` },
          { status: 400 }
        );
    }
  } catch (err) {
    console.error("Error in /api/db POST:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Error de servidor" },
      { status: 500 }
    );
  }
}
