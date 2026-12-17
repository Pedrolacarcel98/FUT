"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Crown,
  ListOrdered,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Vote,
  X,
} from "lucide-react";
import { useFutStore } from "@/lib/store";
import { sendNotification } from "@/lib/notify-client";
import { getEffectiveMatchPhase } from "@/lib/match-phase";
import type { ProgressionChange } from "@/lib/progression";
import {
  CARD_TIER_LABELS,
  TEAM_COLOR_LIST,
  TEAM_COLORS,
  type Player,
  type TeamColorId,
} from "@/types/fut";

export default function AdminMatchControlPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const {
    hydrated,
    isAdmin,
    players,
    matches,
    getMatchPlayers,
    getMatchWaitlist,
    getMatchVotes,
    getPlayerById,
    adminAddPlayerToMatch,
    adminRemovePlayerFromMatch,
    adminReplaceMatchPlayer,
    reopenMatch,
    clearMatchVotes,
    autoBalanceMatchTeams,
    swapMatchPlayerTeam,
    updateMatchDetails,
    deleteMatch,
    updateMatchScoreAndGoals,
    closeMatchVotingAndFinish,
  } = useFutStore();

  const match = matches.find((m) => m.id === params.id);
  const roster = useMemo(
    () => (match ? getMatchPlayers(match.id) : []),
    [match, getMatchPlayers]
  );
  const waitlist = useMemo(
    () => (match ? getMatchWaitlist(match.id) : []),
    [match, getMatchWaitlist]
  );
  const votes = useMemo(
    () => (match ? getMatchVotes(match.id) : []),
    [match, getMatchVotes]
  );

  const [goalsMap, setGoalsMap] = useState<Record<string, number>>({});
  const [assistsMap, setAssistsMap] = useState<Record<string, number>>({});
  const [guestGoalsA, setGuestGoalsA] = useState(0);
  const [guestGoalsB, setGuestGoalsB] = useState(0);
  const [promoteTotw, setPromoteTotw] = useState(true);
  const [finishing, setFinishing] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [progressionSummary, setProgressionSummary] = useState<
    ProgressionChange[]
  >([]);
  const [editingDetails, setEditingDetails] = useState(false);
  const [editDate, setEditDate] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editMaxPlayers, setEditMaxPlayers] = useState(14);
  const [editTeamAName, setEditTeamAName] = useState("");
  const [editTeamBName, setEditTeamBName] = useState("");
  const [editTeamAColor, setEditTeamAColor] = useState<TeamColorId>("white");
  const [editTeamBColor, setEditTeamBColor] = useState<TeamColorId>("black");

  // Substitution modal state (1x1 Titular <-> Reserve respecting strict max_players)
  const [replacingTarget, setReplacingTarget] = useState<{
    player: Player;
    team: "A" | "B";
  } | null>(null);
  const [replaceQuery, setReplaceQuery] = useState("");

  const toLocalDateTimeInput = (iso: string) => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}`;
  };

  useEffect(() => {
    if (match) {
      setEditDate(toLocalDateTimeInput(match.match_date));
      setEditLocation(match.location);
      setEditMaxPlayers(match.max_players ?? 14);
      setEditTeamAName(match.team_a_name);
      setEditTeamBName(match.team_b_name);
      setEditTeamAColor(match.team_a_color ?? "white");
      setEditTeamBColor(match.team_b_color ?? "black");
      setGuestGoalsA(Math.max(0, match.guest_goals_a ?? 0));
      setGuestGoalsB(Math.max(0, match.guest_goals_b ?? 0));
    }
  }, [match]);

  useEffect(() => {
    if (hydrated && !isAdmin) {
      router.replace("/admin/login");
    }
  }, [hydrated, isAdmin, router]);

  useEffect(() => {
    const initialGoals: Record<string, number> = {};
    const initialAssists: Record<string, number> = {};
    for (const r of roster) {
      initialGoals[r.player_id] = r.goals;
      initialAssists[r.player_id] = r.assists;
    }
    setGoalsMap(initialGoals);
    setAssistsMap(initialAssists);
  }, [roster]);

  if (!hydrated || !isAdmin) return null;

  if (!match) {
    return (
      <div className="rounded-3xl border border-[#1F2937] bg-[#111827] p-8 text-center">
        <p className="text-gray-400">Partido no encontrado.</p>
      </div>
    );
  }

  const maxPlayers = match.max_players ?? 14;
  const isFull = roster.length >= maxPlayers;
  const phase = getEffectiveMatchPhase(match);

  const teamA = roster.filter((r) => r.team === "A");
  const teamB = roster.filter((r) => r.team === "B");
  const titularIds = new Set(roster.map((r) => r.player_id));
  const queuedIds = new Set(waitlist.map((w) => w.player_id));
  const availableClubReserves = players.filter(
    (p) => !titularIds.has(p.id) && !queuedIds.has(p.id)
  );

  const avgA = teamA.length
    ? Math.round(
        (teamA.reduce((acc, r) => acc + r.player.overall, 0) / teamA.length) *
          10
      ) / 10
    : 0;
  const avgB = teamB.length
    ? Math.round(
        (teamB.reduce((acc, r) => acc + r.player.overall, 0) / teamB.length) *
          10
      ) / 10
    : 0;

  const scoreA =
    teamA.reduce((sum, r) => sum + (goalsMap[r.player_id] ?? r.goals), 0) +
    guestGoalsA;
  const scoreB =
    teamB.reduce((sum, r) => sum + (goalsMap[r.player_id] ?? r.goals), 0) +
    guestGoalsB;

  const adjustGoal = (playerId: string, delta: number) => {
    setGoalsMap((prev) => ({
      ...prev,
      [playerId]: Math.max(0, (prev[playerId] ?? 0) + delta),
    }));
  };

  const adjustAssist = (playerId: string, delta: number) => {
    setAssistsMap((prev) => ({
      ...prev,
      [playerId]: Math.max(0, (prev[playerId] ?? 0) + delta),
    }));
  };

  const flashNotice = (msg: string, ms = 3200) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, ms);
  };

  const handleAutoBalance = () => {
    const res = autoBalanceMatchTeams(match.id);
    if (!res.ok) {
      flashNotice(res.error ?? "No se pudieron balancear los equipos.");
    } else {
      flashNotice("Equipos autobalanceados según la media actual.");
    }
  };

  const handleSaveScores = () => {
    updateMatchScoreAndGoals(
      match.id,
      scoreA,
      scoreB,
      goalsMap,
      assistsMap,
      guestGoalsA,
      guestGoalsB
    );
    flashNotice(
      "Marcador, goles, asistencias y goles de gatos guardados. Estadísticas y Estado de Forma actualizados."
    );
  };

  const handleFinishMatch = async () => {
    if (finishing) return;
    setFinishing(true);
    const res = await closeMatchVotingAndFinish(match.id, {
      promoteMvpToTotw: promoteTotw,
      scoresAndGoals: {
        scoreA,
        scoreB,
        playerGoals: goalsMap,
        playerAssists: assistsMap,
        guestGoalsA,
        guestGoalsB,
      },
    });
    setFinishing(false);

    if (!res.ok) {
      flashNotice(res.error ?? "No se pudo finalizar el partido.", 4500);
      return;
    }

    const { winnerId, changes } = res;
    setProgressionSummary(changes);
    const winner = getPlayerById(winnerId);
    const winnerChange = changes.find((c) => c.playerId === winnerId);

    if (winner && winner.email && winner.notify_emails !== false) {
      void sendNotification({
        type: "mvp_award",
        to: winner.email,
        nickname: winner.nickname,
        teamAName: match.team_a_name,
        teamBName: match.team_b_name,
        scoreA,
        scoreB,
        newOverall: winnerChange?.newOverall ?? winner.overall,
        promotedToTotw: promoteTotw,
      });
    }

    setNotice(
      winner
        ? `Partido cerrado. MVP oficial: ${winner.nickname}${
            promoteTotw ? " (ascendido a TOTW)" : ""
          }. Ya ha pasado al historial de Rankings.`
        : "Partido cerrado y movido al historial de Rankings."
    );
  };

  const handleReopenMatch = async () => {
    setBusyAction(true);
    const res = await reopenMatch(match.id);
    setBusyAction(false);
    if (!res.ok) {
      flashNotice(res.error ?? "No se pudo reabrir el partido.");
    } else {
      flashNotice(
        "Partido reabierto en modo Partido Jugado · Votación Abierta."
      );
    }
  };

  const handleClearVotes = async () => {
    if (
      !window.confirm(
        `¿Seguro que quieres reiniciar los ${votes.length} votos MVP emitidos en este partido (útil si acabas de corregir los equipos)?`
      )
    ) {
      return;
    }
    setBusyAction(true);
    const res = await clearMatchVotes(match.id);
    setBusyAction(false);
    if (!res.ok) {
      flashNotice(res.error ?? "No se pudieron reiniciar los votos.");
    } else {
      flashNotice("Votos MVP reiniciados a 0.");
    }
  };

  const handleConfirmReplace = async (inPlayer: Player) => {
    if (!replacingTarget || busyAction) return;
    setBusyAction(true);
    const outNickname = replacingTarget.player.nickname;
    const teamLabel =
      replacingTarget.team === "A" ? match.team_a_name : match.team_b_name;
    const res = await adminReplaceMatchPlayer(
      match.id,
      replacingTarget.player.id,
      inPlayer.id
    );
    setBusyAction(false);

    if (!res.ok) {
      flashNotice(res.error ?? "No se pudo realizar la sustitución.", 4500);
      return;
    }
    setReplacingTarget(null);
    setReplaceQuery("");
    flashNotice(
      `Sustitución hecha: entra ${inPlayer.nickname} por ${outNickname} en ${teamLabel} (${roster.length}/${maxPlayers}).`
    );
  };

  const officialMvp = getPlayerById(match.mvp_player_id);

  const handleSaveDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (editMaxPlayers < roster.length) {
      flashNotice(
        `Ya hay ${roster.length} titulares convocados. Quita antes ${
          roster.length - editMaxPlayers
        } jugador(es) si quieres bajar el cupo a ${editMaxPlayers}.`,
        4500
      );
      return;
    }
    updateMatchDetails(match.id, {
      match_date: new Date(editDate).toISOString(),
      location: editLocation,
      max_players: editMaxPlayers,
      team_a_name: editTeamAName,
      team_b_name: editTeamBName,
      team_a_color: editTeamAColor,
      team_b_color: editTeamBColor,
    });
    setEditingDetails(false);
    flashNotice("Datos del partido actualizados.");
  };

  const handleDeleteMatch = () => {
    if (
      window.confirm(
        `¿Seguro que quieres borrar el partido "${match.team_a_name} vs ${match.team_b_name}"?`
      )
    ) {
      deleteMatch(match.id);
      router.push("/admin");
    }
  };

  const normalizedReplaceQuery = replaceQuery.trim().toLowerCase();
  const filteredWaitlistForReplace = waitlist.filter(
    (w) =>
      !normalizedReplaceQuery ||
      w.player.nickname.toLowerCase().includes(normalizedReplaceQuery) ||
      w.player.name.toLowerCase().includes(normalizedReplaceQuery)
  );
  const filteredReservesForReplace = availableClubReserves.filter(
    (p) =>
      !normalizedReplaceQuery ||
      p.nickname.toLowerCase().includes(normalizedReplaceQuery) ||
      p.name.toLowerCase().includes(normalizedReplaceQuery)
  );

  return (
    <div className="space-y-5 pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <Link
            href="/admin"
            className="inline-flex items-center gap-1 text-xs font-semibold text-gray-400 hover:text-amber-400 mb-1"
          >
            <ArrowLeft size={14} /> Volver al Panel
          </Link>
          <h1 className="font-fut text-3xl font-extrabold uppercase text-white leading-none">
            Control de Partido y Equipos
          </h1>
          <p className="text-xs text-gray-400 mt-1">
            {match.location} · Cupo{" "}
            <strong className="text-white">
              {roster.length}/{maxPlayers}
            </strong>
            {waitlist.length > 0 ? ` · ${waitlist.length} en espera` : ""} ·{" "}
            {votes.length}/{roster.length} votos MVP
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditingDetails((prev) => !prev)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1F2937] bg-[#111827] px-3.5 py-2.5 text-xs font-semibold text-gray-200 hover:border-amber-500/40 hover:text-amber-400 transition"
          >
            <Pencil size={13} />
            {editingDetails ? "Cerrar datos" : "Datos / Equipos"}
          </button>
          <button
            type="button"
            onClick={handleDeleteMatch}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-semibold text-red-400 hover:bg-red-500/20 transition"
          >
            <Trash2 size={13} />
            Borrar
          </button>
        </div>
      </div>

      {/* Collapsible Edit Match Details Form */}
      {editingDetails && (
        <form
          onSubmit={handleSaveDetails}
          className="rounded-3xl border border-amber-500/35 bg-[#111827] p-4 sm:p-5 space-y-4"
        >
          <h2 className="font-fut text-xl font-extrabold uppercase text-amber-400">
            Editar Datos, Nombres de Equipo y Cupo
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-gray-300">
                Fecha y hora
              </label>
              <input
                type="datetime-local"
                required
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-gray-300">
                Ubicación / Campo
              </label>
              <input
                type="text"
                required
                value={editLocation}
                onChange={(e) => setEditLocation(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-gray-300">
                Equipo A (nombre y color)
              </label>
              <input
                type="text"
                value={editTeamAName}
                onChange={(e) => setEditTeamAName(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1F2937] bg-[#090D16] p-2.5">
                {TEAM_COLOR_LIST.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setEditTeamAColor(c.id)}
                    style={{ backgroundColor: c.hex }}
                    className={`h-7 w-7 rounded-full border transition ${
                      editTeamAColor === c.id
                        ? "ring-2 ring-amber-400 scale-110 border-white"
                        : "border-white/30 opacity-75 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-gray-300">
                Equipo B (nombre y color)
              </label>
              <input
                type="text"
                value={editTeamBName}
                onChange={(e) => setEditTeamBName(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1F2937] bg-[#090D16] p-2.5">
                {TEAM_COLOR_LIST.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setEditTeamBColor(c.id)}
                    style={{ backgroundColor: c.hex }}
                    className={`h-7 w-7 rounded-full border transition ${
                      editTeamBColor === c.id
                        ? "ring-2 ring-amber-400 scale-110 border-white"
                        : "border-white/30 opacity-75 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-gray-300">
                Cupo máx.:
              </span>
              {[10, 12, 14, 16, 22].map((cap) => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => setEditMaxPlayers(cap)}
                  className={`rounded-xl px-3 py-1.5 font-fut text-sm font-bold ${
                    editMaxPlayers === cap
                      ? "bg-amber-500 text-slate-950"
                      : "bg-[#090D16] border border-[#1F2937] text-gray-300"
                  }`}
                >
                  {cap}
                </button>
              ))}
            </div>
            <button
              type="submit"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <Save size={14} /> Guardar cambios
            </button>
          </div>
        </form>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm text-emerald-300">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Progression Summary after closing match */}
      {progressionSummary.length > 0 && (
        <section className="rounded-3xl border border-amber-500/35 bg-[#111827] p-4 sm:p-5 space-y-3">
          <h2 className="font-fut text-xl font-extrabold uppercase text-amber-400">
            Resumen de Subidas y Bajadas Aplicadas
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {progressionSummary.map((ch) => (
              <div
                key={ch.playerId}
                className="flex items-center justify-between rounded-2xl bg-[#090D16] border border-[#1F2937] px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="font-bold text-white flex items-center gap-1.5">
                    {ch.isMvp && <Crown size={13} className="text-amber-400" />}
                    {ch.nickname}
                  </div>
                  <div className="text-[11px] text-gray-400">
                    {ch.newBonus !== ch.previousBonus ? (
                      <span
                        className={`font-semibold ${
                          ch.newBonus > ch.previousBonus
                            ? "text-emerald-400"
                            : "text-red-400"
                        }`}
                      >
                        Forma{" "}
                        {ch.previousBonus >= 0
                          ? `+${ch.previousBonus}`
                          : ch.previousBonus}{" "}
                        →{" "}
                        {ch.newBonus >= 0 ? `+${ch.newBonus}` : ch.newBonus}
                      </span>
                    ) : (
                      <span className="text-gray-400">Forma sin cambios</span>
                    )}
                    {ch.previousTier !== ch.newTier && (
                      <span className="ml-1.5 text-amber-300 font-semibold">
                        · {CARD_TIER_LABELS[ch.previousTier]} →{" "}
                        {CARD_TIER_LABELS[ch.newTier]}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-fut text-lg font-extrabold text-white">
                    {ch.previousOverall} → {ch.newOverall}
                  </div>
                  <div
                    className={`inline-flex items-center gap-0.5 text-[11px] font-bold ${
                      ch.delta > 0
                        ? "text-emerald-400"
                        : ch.delta < 0
                        ? "text-red-400"
                        : "text-gray-400"
                    }`}
                  >
                    {ch.delta > 0 && <TrendingUp size={11} />}
                    {ch.delta < 0 && <TrendingDown size={11} />}
                    {ch.delta > 0 ? `+${ch.delta}` : ch.delta}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Mobile-First Scoreboard */}
      <div className="rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 text-center space-y-2.5">
        <span className="inline-block text-[11px] font-bold uppercase tracking-widest text-amber-400">
          {phase === "signup_open"
            ? `Convocatoria abierta (${roster.length}/${maxPlayers})`
            : phase === "voting_open"
            ? "⚽ Partido Jugado · Votación MVP Abierta (visible en Inicio hasta cierre)"
            : "Partido Cerrado y Archivado en Rankings"}
        </span>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-5">
          <span className="font-fut text-lg sm:text-2xl font-extrabold uppercase text-white text-right break-words leading-tight min-w-0">
            {match.team_a_name}
          </span>
          <span className="rounded-2xl bg-[#090D16] border border-amber-500/30 px-3.5 sm:px-5 py-1.5 sm:py-2 font-fut text-3xl sm:text-4xl font-extrabold text-amber-400 whitespace-nowrap shrink-0">
            {scoreA} - {scoreB}
          </span>
          <span className="font-fut text-lg sm:text-2xl font-extrabold uppercase text-white text-left break-words leading-tight min-w-0">
            {match.team_b_name}
          </span>
        </div>
        {officialMvp && (
          <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
            <Crown size={14} /> MVP Oficial: {officialMvp.nickname}
          </div>
        )}
      </div>

      {/* Teams Roster — Mobile-First 2-Row Cards (Swap, Replace 1x1, Remove + Goals/Assists ALWAYS available to Admin) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[
          {
            side: "A" as const,
            otherName: match.team_b_name,
            name: match.team_a_name,
            color: TEAM_COLORS[match.team_a_color ?? "white"],
            avg: avgA,
            list: teamA,
            guestGoals: guestGoalsA,
            adjustGuestGoals: (delta: number) =>
              setGuestGoalsA((prev) => Math.max(0, prev + delta)),
          },
          {
            side: "B" as const,
            otherName: match.team_a_name,
            name: match.team_b_name,
            color: TEAM_COLORS[match.team_b_color ?? "black"],
            avg: avgB,
            list: teamB,
            guestGoals: guestGoalsB,
            adjustGuestGoals: (delta: number) =>
              setGuestGoalsB((prev) => Math.max(0, prev + delta)),
          },
        ].map((team) => (
          <div
            key={team.side}
            style={{ borderColor: team.color.border }}
            className="rounded-3xl border bg-[#111827] p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-fut text-xl font-extrabold uppercase text-white flex items-center gap-2 min-w-0">
                <span
                  title={team.color.label}
                  style={{ backgroundColor: team.color.hex }}
                  className="h-4 w-4 rounded-full border border-white/50 shrink-0"
                />
                <span className="truncate">{team.name}</span>
                <span className="text-sm text-gray-400 shrink-0">
                  ({team.list.length})
                </span>
              </h2>
              <span className="font-fut text-sm font-bold text-amber-400 shrink-0">
                MEDIA {team.avg}
              </span>
            </div>

            <div className="space-y-2.5">
              {team.list.length > 0 ? (
                team.list.map(({ player }) => {
                  const g = goalsMap[player.id] ?? 0;
                  const a = assistsMap[player.id] ?? 0;
                  return (
                    <div
                      key={player.id}
                      className="rounded-2xl bg-[#090D16] border border-[#1F2937] p-2.5 sm:p-3 space-y-2.5"
                    >
                      {/* Row 1: Player Identity + Touch-Friendly Team/Substitute/Remove Actions */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">
                            {player.nickname}
                          </div>
                          <div className="text-[11px] text-gray-400">
                            {player.position} · Media{" "}
                            <strong className="text-amber-400">
                              {player.overall}
                            </strong>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              swapMatchPlayerTeam(match.id, player.id)
                            }
                            title={`Mover a ${team.otherName}`}
                            className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#1F2937] bg-[#111827] px-2.5 text-[11px] font-bold text-gray-200 hover:border-amber-400 hover:text-amber-300 active:scale-95 transition"
                          >
                            <ArrowLeftRight size={13} />
                            <span>{team.side === "A" ? "→ B" : "→ A"}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setReplaceQuery("");
                              setReplacingTarget({ player, team: team.side });
                            }}
                            title="Sustituir por un jugador reserva (mantiene el cupo)"
                            className="inline-flex h-9 items-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20 active:scale-95 transition"
                          >
                            <RefreshCw size={13} />
                            <span>Sustituir</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={async () => {
                              setBusyAction(true);
                              const res = await adminRemovePlayerFromMatch(
                                match.id,
                                player.id
                              );
                              setBusyAction(false);
                              if (!res.ok) {
                                flashNotice(
                                  res.error ?? "No se pudo quitar al jugador."
                                );
                              } else if ((res.promotedCount ?? 0) > 0) {
                                flashNotice(
                                  `${player.nickname} retirado. El #1 de la Lista de Espera ha subido automáticamente.`
                                );
                              } else {
                                flashNotice(
                                  `${player.nickname} retirado (${
                                    roster.length - 1
                                  }/${maxPlayers}).`
                                );
                              }
                            }}
                            title="Quitar del partido"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#1F2937] bg-[#111827] text-gray-400 hover:border-red-500/40 hover:text-red-400 active:scale-95 transition"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {/* Row 2: Comfortable Mobile Counters for Goals & Assists */}
                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex items-center justify-between rounded-xl bg-[#111827] border border-[#1F2937] px-2.5 py-1">
                          <span className="text-[11px] font-semibold text-gray-300">
                            ⚽ Goles
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => adjustGoal(player.id, -1)}
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#090D16] text-gray-300 hover:text-amber-400 active:scale-95"
                            >
                              <Minus size={13} />
                            </button>
                            <span className="font-fut text-lg font-extrabold text-emerald-400 w-5 text-center">
                              {g}
                            </span>
                            <button
                              type="button"
                              onClick={() => adjustGoal(player.id, 1)}
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#090D16] text-gray-300 hover:text-emerald-400 active:scale-95"
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between rounded-xl bg-[#111827] border border-[#1F2937] px-2.5 py-1">
                          <span className="text-[11px] font-semibold text-gray-300">
                            🎯 Asist.
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => adjustAssist(player.id, -1)}
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#090D16] text-gray-300 hover:text-amber-400 active:scale-95"
                            >
                              <Minus size={13} />
                            </button>
                            <span className="font-fut text-lg font-extrabold text-sky-400 w-5 text-center">
                              {a}
                            </span>
                            <button
                              type="button"
                              onClick={() => adjustAssist(player.id, 1)}
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#090D16] text-gray-300 hover:text-sky-400 active:scale-95"
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-gray-500 py-2">
                  Sin jugadores en {team.name}.
                </p>
              )}

              {/* Goles de gatos (invitados sin carta) */}
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <span>🐱 Goles de gatos</span>
                  </div>
                  <div className="text-[10px] text-gray-400">
                    Suma total de goles de invitados sin carta (suman al marcador)
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label={`Restar gol de gatos en ${team.name}`}
                    onClick={() => team.adjustGuestGoals(-1)}
                    className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#090D16] border border-[#1F2937] text-gray-300 hover:border-amber-500/40 hover:text-amber-400 active:scale-95 transition"
                  >
                    <Minus size={14} />
                  </button>
                  <span className="font-fut text-xl font-extrabold text-amber-300 w-6 text-center">
                    {team.guestGoals}
                  </span>
                  <button
                    type="button"
                    aria-label={`Sumar gol de gatos en ${team.name}`}
                    onClick={() => team.adjustGuestGoals(1)}
                    className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#090D16] border border-[#1F2937] text-gray-300 hover:border-emerald-500/40 hover:text-emerald-400 active:scale-95 transition"
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Waitlist Queue Section (Admin) */}
      {waitlist.length > 0 && (
        <section className="rounded-3xl border border-amber-500/35 bg-[#111827] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-fut text-xl font-extrabold uppercase text-amber-400 flex items-center gap-2">
              <ListOrdered size={18} />
              Lista de Espera ({waitlist.length})
            </h2>
            <span className="text-xs text-gray-400">
              {isFull
                ? 'Cupo lleno: usa "Sustituir" arriba para meter a un suplente'
                : "Hay hueco libre: puedes subir a un suplente a A o B"}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {waitlist.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between rounded-xl bg-[#090D16] border border-[#1F2937] px-3 py-2.5 gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-fut text-sm font-extrabold ${
                      w.position === 1
                        ? "bg-amber-400 text-slate-950"
                        : "bg-[#111827] border border-[#1F2937] text-amber-400"
                    }`}
                  >
                    #{w.position}
                  </span>
                  <div className="truncate">
                    <div className="text-xs font-bold text-white truncate">
                      {w.player.nickname}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-gray-400">
                      <span>
                        {w.player.position} · {w.player.overall}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5 font-mono text-amber-300">
                        <Clock size={10} />
                        {new Date(w.joined_at).toLocaleTimeString("es-ES", {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!isFull && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await adminAddPlayerToMatch(
                            match.id,
                            w.player_id,
                            "A"
                          );
                          if (!res.ok) flashNotice(res.error ?? "Error");
                        }}
                        className="rounded-lg bg-sky-500/15 border border-sky-500/35 px-2 py-1.5 text-[10px] font-bold text-sky-300"
                      >
                        + A
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await adminAddPlayerToMatch(
                            match.id,
                            w.player_id,
                            "B"
                          );
                          if (!res.ok) flashNotice(res.error ?? "Error");
                        }}
                        className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-2 py-1.5 text-[10px] font-bold text-amber-300"
                      >
                        + B
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminRemovePlayerFromMatch(
                        match.id,
                        w.player_id
                      );
                      if (!res.ok) {
                        flashNotice(
                          res.error ?? "No se pudo quitar de la lista de espera."
                        );
                      } else {
                        flashNotice(
                          `${w.player.nickname} eliminado de la Lista de Espera.`
                        );
                      }
                    }}
                    title="Quitar de la lista de espera"
                    className="rounded-lg border border-[#1F2937] p-1.5 text-gray-400 hover:border-red-500/40 hover:text-red-400"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Admin Add Available Reserves (strictly respects max_players cap!) */}
      {availableClubReserves.length > 0 && (
        <section className="rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-fut text-xl font-extrabold uppercase text-white flex items-center gap-2">
              <UserPlus size={18} className="text-sky-400" />
              Reservas del Club ({availableClubReserves.length})
            </h2>
            <span className="text-xs text-gray-400">
              {isFull
                ? `Cupo cubierto (${roster.length}/${maxPlayers}) · Pulsa "Sustituir" en un titular para cambiarlo`
                : `Quedan ${maxPlayers - roster.length} plaza(s) hasta completar ${maxPlayers}`}
            </span>
          </div>

          {!isFull || phase === "signup_open" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {availableClubReserves.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl bg-[#090D16] border border-[#1F2937] px-3 py-2.5 gap-2"
                >
                  <div className="truncate">
                    <div className="text-xs font-bold text-white truncate">
                      {p.nickname}
                    </div>
                    <div className="text-[10px] text-gray-500">
                      {p.position} · Media {p.overall}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isFull ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await adminAddPlayerToMatch(
                              match.id,
                              p.id,
                              "A"
                            );
                            if (!res.ok) {
                              flashNotice(
                                res.error ??
                                  "No se pudo añadir el jugador al partido."
                              );
                            }
                          }}
                          className="rounded-lg bg-sky-500/15 border border-sky-500/35 px-2.5 py-1.5 text-[11px] font-bold text-sky-300 hover:bg-sky-500/25"
                        >
                          + A
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await adminAddPlayerToMatch(
                              match.id,
                              p.id,
                              "B"
                            );
                            if (!res.ok) {
                              flashNotice(
                                res.error ??
                                  "No se pudo añadir el jugador al partido."
                              );
                            }
                          }}
                          className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25"
                        >
                          + B
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await adminAddPlayerToMatch(
                            match.id,
                            p.id
                          );
                          if (!res.ok) {
                            flashNotice(
                              res.error ??
                                "No se pudo añadir a la lista de espera."
                            );
                          } else {
                            flashNotice(
                              `${p.nickname} añadido #${
                                res.queuePosition ?? waitlist.length + 1
                              } en la Lista de Espera.`
                            );
                          }
                        }}
                        className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25"
                      >
                        + Espera
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      )}

      {/* Actions Panel */}
      <div className="rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleSaveScores}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-xs sm:text-sm font-extrabold text-slate-950 hover:bg-emerald-400 active:scale-[0.99] transition"
          >
            <Save size={16} />
            Guardar Marcador, Goles y Equipos
          </button>

          <button
            type="button"
            onClick={handleAutoBalance}
            disabled={roster.length < 2}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-4 py-2.5 text-xs font-bold text-sky-300 hover:bg-sky-500/20 transition disabled:opacity-40"
          >
            <Scale size={15} />
            Autobalancear Equipos
          </button>

          {phase === "voting_open" && (
            <Link
              href={`/vote/${match.id}`}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 transition"
            >
              <Vote size={15} />
              Ver Votación MVP ({votes.length}/{roster.length})
            </Link>
          )}

          {votes.length > 0 && match.status !== "finished" && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleClearVotes}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20 transition"
            >
              <RotateCcw size={14} />
              Reiniciar Votos ({votes.length})
            </button>
          )}
        </div>

        {match.status !== "finished" ? (
          <div className="pt-3 border-t border-[#1F2937] space-y-3">
            <label className="flex items-start sm:items-center gap-2.5 text-xs text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={promoteTotw}
                onChange={(e) => setPromoteTotw(e.target.checked)}
                className="mt-0.5 sm:mt-0 h-4 w-4 rounded accent-amber-500 shrink-0"
              />
              <span>
                Ascender automáticamente la carta del MVP ganador a nivel{" "}
                <strong className="text-amber-400">TOTW</strong> (y devolver el
                anterior TOTW a su rareza por media)
              </span>
            </label>

            <button
              type="button"
              onClick={handleFinishMatch}
              disabled={finishing}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-xs sm:text-sm font-extrabold text-slate-950 hover:bg-amber-400 transition disabled:opacity-60"
            >
              <Crown size={16} />
              {finishing
                ? "Cerrando partido..."
                : "Cerrar Partido, Elegir MVP y Archivar en Rankings"}
            </button>
          </div>
        ) : (
          <div className="pt-3 border-t border-[#1F2937] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-gray-400">
              Este partido ya está cerrado en Rankings. Si necesitas reabrir la
              votación MVP o devolverlo a Inicio, pulsa Reabrir.
            </p>
            <button
              type="button"
              disabled={busyAction}
              onClick={handleReopenMatch}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-bold text-amber-300 hover:bg-amber-500/25 transition shrink-0"
            >
              <RotateCcw size={14} />
              Reabrir Partido / Votación
            </button>
          </div>
        )}
      </div>

      {/* Mobile Bottom-Sheet / Modal for 1x1 Substitution (Titular <-> Reserve) */}
      {replacingTarget && (
        <div
          onClick={() => !busyAction && setReplacingTarget(null)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#1F2937]">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                  Sustitución 1 por 1 (Cupo {roster.length}/{maxPlayers} intacto)
                </p>
                <h3 className="font-fut text-2xl font-extrabold uppercase text-white">
                  Cambiar a {replacingTarget.player.nickname}
                </h3>
                <p className="text-xs text-gray-400">
                  El reserva elegido ocupará su puesto en{" "}
                  <strong className="text-white">
                    {replacingTarget.team === "A"
                      ? match.team_a_name
                      : match.team_b_name}
                  </strong>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplacingTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1F2937] text-gray-300 hover:text-white shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            <div className="relative my-3">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500"
              />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Buscar reserva por mote o nombre..."
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] pl-9 pr-3.5 py-2.5 text-base sm:text-sm text-white placeholder-gray-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
              {filteredWaitlistForReplace.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                    En Lista de Espera ({filteredWaitlistForReplace.length})
                  </div>
                  {filteredWaitlistForReplace.map((w) => (
                    <button
                      type="button"
                      key={w.id}
                      disabled={busyAction}
                      onClick={() => handleConfirmReplace(w.player)}
                      className="w-full flex items-center justify-between rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-left hover:bg-amber-500/20 transition disabled:opacity-50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-400 font-fut text-sm font-extrabold text-slate-950">
                          #{w.position}
                        </span>
                        <div className="truncate">
                          <div className="text-sm font-bold text-white truncate">
                            {w.player.nickname}
                          </div>
                          <div className="text-[11px] text-gray-300">
                            {w.player.position} · Media {w.player.overall}
                          </div>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-xs font-extrabold text-slate-950 shrink-0">
                        {busyAction ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          "Meter"
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                  Otros Reservas del Club ({filteredReservesForReplace.length})
                </div>
                {filteredReservesForReplace.length > 0 ? (
                  filteredReservesForReplace.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      disabled={busyAction}
                      onClick={() => handleConfirmReplace(p)}
                      className="w-full flex items-center justify-between rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 text-left hover:border-amber-500/40 transition disabled:opacity-50"
                    >
                      <div className="truncate">
                        <div className="text-sm font-bold text-white truncate">
                          {p.nickname}
                        </div>
                        <div className="text-[11px] text-gray-400 truncate">
                          {p.name} · {p.position} · Media {p.overall}
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-300 shrink-0">
                        {busyAction ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          "Cambiar"
                        )}
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-gray-500 py-3 text-center">
                    No hay más jugadores disponibles con ese filtro.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
