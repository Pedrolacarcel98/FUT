"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  ListOrdered,
  Loader2,
  LogIn,
  MapPin,
  MoreVertical,
  Pencil,
  Sparkles,
  Trash2,
  UserMinus,
  UserPlus,
  Vote,
} from "lucide-react";
import { useFutStore } from "@/lib/store";
import { getEffectiveMatchPhase } from "@/lib/match-phase";
import { FutCard } from "@/components/fut/FutCard";
import { PlayerCardModal } from "@/components/fut/PlayerCardModal";
import { TEAM_COLORS, type Player } from "@/types/fut";

function useNowTick() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function getCountdown(targetIso: string, now: number | null) {
  if (now === null) {
    return {
      days: null,
      hours: null,
      minutes: null,
      seconds: null,
      passed: false,
    };
  }
  const diff = new Date(targetIso).getTime() - now;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, passed: true };
  }
  return {
    days: Math.floor(diff / (1000 * 60 * 60 * 24)),
    hours: Math.floor((diff / (1000 * 60 * 60)) % 24),
    minutes: Math.floor((diff / (1000 * 60)) % 60),
    seconds: Math.floor((diff / 1000) % 60),
    passed: false,
  };
}

function formatArrivalTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function HomePage() {
  const {
    matches,
    isAdmin,
    currentPlayer,
    joinOrSwitchTeam,
    leaveMatch,
    deleteMatch,
    getMatchPlayers,
    getMatchWaitlist,
    getMatchVotes,
    hasCurrentPlayerVotedInMatch,
    getPlayerCareerStats,
  } = useFutStore();

  const now = useNowTick();
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [busyMatchId, setBusyMatchId] = useState<string | null>(null);
  const [matchFeedback, setMatchFeedback] = useState<{
    matchId: string;
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Home displays all active matches until Admin manually closes them (status !== 'finished')
  const activeMatches = useMemo(() => {
    if (now === null) return [];
    return matches
      .filter((m) => getEffectiveMatchPhase(m, now) !== "finished")
      .sort((a, b) => {
        const phaseA = getEffectiveMatchPhase(a, now);
        const phaseB = getEffectiveMatchPhase(b, now);
        // Upcoming signups first (soonest first), then played matches awaiting admin closure (newest first)
        if (phaseA !== phaseB) {
          return phaseA === "signup_open" ? -1 : 1;
        }
        if (phaseA === "signup_open") {
          return (
            new Date(a.match_date).getTime() - new Date(b.match_date).getTime()
          );
        }
        return (
          new Date(b.match_date).getTime() - new Date(a.match_date).getTime()
        );
      });
  }, [matches, now]);

  const showMatchToast = (
    matchId: string,
    type: "ok" | "error",
    text: string
  ) => {
    setMatchFeedback({ matchId, type, text });
    setTimeout(() => {
      setMatchFeedback((prev) => (prev?.matchId === matchId ? null : prev));
    }, 4500);
  };

  const handleJoinOrSwitch = async (
    matchId: string,
    team: "A" | "B",
    teamName: string,
    maxPlayers: number
  ) => {
    if (busyMatchId === matchId) return;
    setBusyMatchId(matchId);
    const res = await joinOrSwitchTeam(matchId, team);
    setBusyMatchId(null);

    if (!res.ok) {
      showMatchToast(
        matchId,
        "error",
        res.error ?? "No se pudo completar la inscripción."
      );
      return;
    }

    if (res.action === "waitlisted") {
      showMatchToast(
        matchId,
        "ok",
        `¡El cupo (${maxPlayers}/${maxPlayers}) se acaba de completar! Has entrado #${
          res.queuePosition ?? 1
        } en la Lista de Espera por orden de llegada.`
      );
    } else if (res.action === "switched") {
      showMatchToast(matchId, "ok", `Te has cambiado a ${teamName}.`);
    } else {
      showMatchToast(matchId, "ok", `¡Apuntado en ${teamName}!`);
    }
  };

  const handleJoinWaitlist = async (matchId: string) => {
    if (busyMatchId === matchId) return;
    setBusyMatchId(matchId);
    const res = await joinOrSwitchTeam(matchId);
    setBusyMatchId(null);

    if (!res.ok) {
      showMatchToast(
        matchId,
        "error",
        res.error ?? "No se pudo entrar en la Lista de Espera."
      );
      return;
    }

    if (res.action === "joined") {
      showMatchToast(
        matchId,
        "ok",
        "¡Justo había quedado una plaza libre y has entrado directamente al partido!"
      );
    } else {
      showMatchToast(
        matchId,
        "ok",
        `Estás #${
          res.queuePosition ?? 1
        } en la Lista de Espera. Si alguien se desapunta, el #1 entra automáticamente.`
      );
    }
  };

  const handleLeave = async (matchId: string) => {
    if (busyMatchId === matchId) return;
    setBusyMatchId(matchId);
    const res = await leaveMatch(matchId);
    setBusyMatchId(null);

    if (!res.ok) {
      showMatchToast(matchId, "error", res.error ?? "No se pudo desapuntar.");
    } else if (res.outcome === "left_waitlist") {
      showMatchToast(matchId, "ok", "Has salido de la Lista de Espera.");
    } else {
      showMatchToast(matchId, "ok", "Te has desapuntado de la convocatoria.");
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
            Jornadas en Curso
          </p>
          <h1 className="font-fut text-3xl sm:text-4xl font-extrabold uppercase tracking-wide text-white">
            Convocatorias y Partidos
          </h1>
        </div>
        <Link
          href="/players"
          className="text-xs font-semibold text-amber-400 hover:text-amber-300 flex items-center gap-0.5 shrink-0"
        >
          Álbum FUT <ChevronRight size={14} />
        </Link>
      </div>

      {/* Active Matches (Open Call-Ups + Played Matches Awaiting Admin Closure) */}
      {activeMatches.length > 0 ? (
        activeMatches.map((match) => {
          const phase = getEffectiveMatchPhase(match, now ?? Date.now());
          const isPlayed = phase === "voting_open";
          const roster = getMatchPlayers(match.id);
          const waitlist = getMatchWaitlist(match.id);
          const votes = getMatchVotes(match.id);
          const hasVoted = hasCurrentPlayerVotedInMatch(match.id);
          const teamA = roster.filter((mp) => mp.team === "A");
          const teamB = roster.filter((mp) => mp.team === "B");
          const maxPlayers = match.max_players ?? 14;
          const isFull = roster.length >= maxPlayers;
          const isBusy = busyMatchId === match.id;

          const avgA = teamA.length
            ? Math.round(
                (teamA.reduce((acc, p) => acc + p.player.overall, 0) /
                  teamA.length) *
                  10
              ) / 10
            : 0;
          const avgB = teamB.length
            ? Math.round(
                (teamB.reduce((acc, p) => acc + p.player.overall, 0) /
                  teamB.length) *
                  10
              ) / 10
            : 0;

          const countdown = getCountdown(match.match_date, now);
          const myEntry = currentPlayer
            ? roster.find((mp) => mp.player_id === currentPlayer.id)
            : undefined;
          const myWaitlistEntry = currentPlayer
            ? waitlist.find((w) => w.player_id === currentPlayer.id)
            : undefined;

          const feedback =
            matchFeedback?.matchId === match.id ? matchFeedback : null;

          return (
            <section
              key={match.id}
              className={`rounded-3xl border bg-[#111827] p-4 sm:p-6 shadow-xl space-y-4 sm:space-y-5 ${
                isPlayed ? "border-emerald-500/35" : "border-[#1F2937]"
              }`}
            >
              {/* Header + Countdown / Scoreboard */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                      isPlayed
                        ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                        : isFull
                        ? "bg-amber-500/15 border-amber-400/40 text-amber-300"
                        : "bg-sky-500/15 border-sky-400/35 text-sky-300"
                    }`}
                  >
                    <Sparkles size={12} className="shrink-0" />{" "}
                    {isPlayed
                      ? "Partido Jugado · Votación MVP Abierta"
                      : isFull
                      ? `CUPO CUBIERTO (${roster.length}/${maxPlayers})${
                          waitlist.length > 0
                            ? ` · ${waitlist.length} EN ESPERA`
                            : ""
                        }`
                      : `Convocatoria Abierta (${roster.length}/${maxPlayers})`}
                  </span>

                  {!isPlayed && (
                    <h2 className="mt-2 font-fut text-2xl sm:text-3xl font-extrabold uppercase text-white break-words leading-tight">
                      {match.team_a_name}{" "}
                      <span className="text-amber-400">VS</span>{" "}
                      {match.team_b_name}
                    </h2>
                  )}
                </div>

                <div className="flex items-start gap-2 shrink-0">
                  {!isPlayed && !countdown.passed && (
                    <div className="flex items-center gap-1 sm:gap-1.5 rounded-2xl bg-[#090D16] border border-[#1F2937] px-2.5 sm:px-3 py-1.5 sm:py-2">
                      {[
                        { label: "D", value: countdown.days },
                        { label: "H", value: countdown.hours },
                        { label: "M", value: countdown.minutes },
                        { label: "S", value: countdown.seconds },
                      ].map((unit) => (
                        <div
                          key={unit.label}
                          className="text-center min-w-[28px] sm:min-w-[34px]"
                        >
                          <div className="font-fut text-lg sm:text-xl font-extrabold text-amber-400 leading-none">
                            {unit.value === null
                              ? "--"
                              : String(unit.value).padStart(2, "0")}
                          </div>
                          <div className="text-[9px] font-semibold text-gray-500 mt-0.5">
                            {unit.label}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {isAdmin && (
                    <div className="relative">
                      <button
                        type="button"
                        aria-label="Opciones de administrador del partido"
                        onClick={() =>
                          setOpenMenuId(
                            openMenuId === match.id ? null : match.id
                          )
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#1F2937] bg-[#090D16] text-gray-300 hover:border-amber-500/40 hover:text-amber-400 transition"
                      >
                        <MoreVertical size={16} />
                      </button>

                      {openMenuId === match.id && (
                        <div className="absolute right-0 mt-1.5 z-20 w-52 rounded-2xl border border-[#1F2937] bg-[#090D16] p-1.5 shadow-2xl space-y-1">
                          <Link
                            href={`/admin/matches/${match.id}`}
                            onClick={() => setOpenMenuId(null)}
                            className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold text-gray-200 hover:bg-[#111827] hover:text-amber-400"
                          >
                            <Pencil size={13} />
                            Gestionar equipos / acta
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              if (
                                window.confirm(
                                  `¿Seguro que quieres borrar el partido "${match.team_a_name} vs ${match.team_b_name}"?`
                                )
                              ) {
                                deleteMatch(match.id);
                              }
                            }}
                            className="w-full flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold text-red-400 hover:bg-red-500/15"
                          >
                            <Trash2 size={13} />
                            Borrar partido
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Scoreboard Banner when Match is Played */}
              {isPlayed && (
                <div className="rounded-2xl bg-[#090D16] border border-emerald-500/25 p-3.5 sm:p-4 space-y-3">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
                    <div className="text-right min-w-0">
                      <div className="font-fut text-lg sm:text-2xl font-extrabold uppercase text-white break-words leading-tight">
                        {match.team_a_name}
                      </div>
                      {(match.guest_goals_a ?? 0) > 0 && (
                        <div className="text-[11px] font-semibold text-amber-300/90 mt-0.5">
                          Gatos ⚽{" "}
                          {(match.guest_goals_a ?? 0) > 1
                            ? `x${match.guest_goals_a}`
                            : ""}
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl bg-[#111827] border border-amber-500/35 px-3.5 sm:px-5 py-1.5 font-fut text-2xl sm:text-4xl font-extrabold text-amber-400 whitespace-nowrap shrink-0">
                      {match.score_a} - {match.score_b}
                    </div>
                    <div className="text-left min-w-0">
                      <div className="font-fut text-lg sm:text-2xl font-extrabold uppercase text-white break-words leading-tight">
                        {match.team_b_name}
                      </div>
                      {(match.guest_goals_b ?? 0) > 0 && (
                        <div className="text-[11px] font-semibold text-amber-300/90 mt-0.5">
                          ⚽{" "}
                          {(match.guest_goals_b ?? 0) > 1
                            ? `x${match.guest_goals_b} `
                            : ""}
                          Gatos
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 pt-1">
                    <Link
                      href={`/vote/${match.id}`}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-slate-950 hover:bg-emerald-400 active:scale-[0.99] transition"
                    >
                      <Vote size={16} />
                      {hasVoted
                        ? `Ver Votación MVP (${votes.length}/${roster.length} votos)`
                        : `Votar al MVP del Partido (${votes.length}/${roster.length} votos)`}
                    </Link>

                    {isAdmin && (
                      <Link
                        href={`/admin/matches/${match.id}`}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 px-4 py-2.5 text-xs sm:text-sm font-bold text-amber-300 hover:bg-amber-500/25 transition"
                      >
                        <Pencil size={14} />
                        Gestionar Equipos / Cerrar Acta
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {/* Direct Admin Quick-Edit Banner even in signup_open */}
              {!isPlayed && isAdmin && (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5">
                  <span className="text-xs text-amber-200 font-medium">
                    Modo Admin activo
                  </span>
                  <Link
                    href={`/admin/matches/${match.id}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 shrink-0"
                  >
                    <Pencil size={13} /> Gestionar Equipos
                  </Link>
                </div>
              )}

              {/* Date, Time & Maps */}
              <div className="flex flex-wrap gap-2 text-xs text-gray-300">
                <div className="flex items-center gap-1.5 rounded-xl bg-[#090D16] border border-[#1F2937] px-3 py-2">
                  <Calendar size={14} className="text-amber-400 shrink-0" />
                  <span>
                    {new Date(match.match_date).toLocaleDateString("es-ES", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 rounded-xl bg-[#090D16] border border-[#1F2937] px-3 py-2">
                  <Clock size={14} className="text-amber-400 shrink-0" />
                  <span>
                    {new Date(match.match_date).toLocaleTimeString("es-ES", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    h
                  </span>
                </div>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    match.location
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 rounded-xl bg-[#090D16] border border-[#1F2937] px-3 py-2 hover:border-emerald-500/40 hover:text-emerald-300 transition min-w-0 max-w-full"
                >
                  <MapPin size={14} className="text-emerald-400 shrink-0" />
                  <span className="truncate">{match.location}</span>
                  <ExternalLink size={12} className="text-gray-500 shrink-0" />
                </a>
              </div>

              {/* Prompt if not signed in */}
              {!currentPlayer && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                  <span className="text-xs text-amber-200">
                    {isPlayed
                      ? "Inicia sesión con tu cuenta de jugador para votar al MVP de este partido."
                      : "Inicia sesión con tu cuenta de jugador para apuntarte por orden de llegada o entrar en la lista de espera."}
                  </span>
                  <Link
                    href="/auth"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 shrink-0"
                  >
                    <LogIn size={14} /> Entrar / Registrarme
                  </Link>
                </div>
              )}

              {/* Toast Feedback */}
              {feedback && (
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    feedback.type === "ok"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : "border-red-500/35 bg-red-500/10 text-red-300"
                  }`}
                >
                  {feedback.type === "ok" ? (
                    <CheckCircle2 size={15} className="shrink-0" />
                  ) : (
                    <AlertCircle size={15} className="shrink-0" />
                  )}
                  {feedback.text}
                </div>
              )}

              {/* Live Team A vs Team B */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4 pt-0.5">
                {[
                  {
                    side: "A" as const,
                    name: match.team_a_name,
                    color: TEAM_COLORS[match.team_a_color ?? "white"],
                    avg: avgA,
                    members: teamA,
                    badge: "bg-sky-500/20 text-sky-300 border-sky-400/30",
                    joinBtn: "bg-sky-500 text-slate-950 hover:bg-sky-400",
                  },
                  {
                    side: "B" as const,
                    name: match.team_b_name,
                    color: TEAM_COLORS[match.team_b_color ?? "black"],
                    avg: avgB,
                    members: teamB,
                    badge: "bg-amber-500/20 text-amber-300 border-amber-400/30",
                    joinBtn: "bg-amber-500 text-slate-950 hover:bg-amber-400",
                  },
                ].map((col) => {
                  const isInThisTeam = myEntry?.team === col.side;
                  const isInOtherTeam = Boolean(myEntry && !isInThisTeam);

                  return (
                    <div
                      key={col.side}
                      style={{
                        borderColor: col.color.border,
                        backgroundColor: col.color.bgSoft,
                      }}
                      className="rounded-2xl border p-3.5 sm:p-4 flex flex-col gap-3 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            title={`Color: ${col.color.label}`}
                            style={{ backgroundColor: col.color.hex }}
                            className="h-4 w-4 rounded-full border border-white/50 shrink-0 shadow-sm"
                          />
                          <h3 className="font-fut text-lg sm:text-xl font-extrabold uppercase text-white truncate">
                            {col.name}
                          </h3>
                          <span className="text-xs font-bold text-gray-400 shrink-0">
                            ({col.members.length})
                          </span>
                        </div>
                        <span
                          className={`rounded-xl border px-2.5 py-0.5 font-fut text-sm font-extrabold shrink-0 ${col.badge}`}
                        >
                          MEDIA {col.avg}
                        </span>
                      </div>

                      {/* Mini FUT Cards */}
                      <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar min-h-[164px] items-center">
                        {col.members.length > 0 ? (
                          col.members.map(({ player, goals }) => {
                            const isMe = currentPlayer?.id === player.id;
                            return (
                              <div
                                key={player.id}
                                className={`relative rounded-2xl p-0.5 transition shrink-0 ${
                                  isMe ? "ring-2 ring-emerald-400" : ""
                                }`}
                              >
                                {isPlayed && goals > 0 && (
                                  <span className="absolute top-1.5 right-1.5 z-10 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950 shadow">
                                    ⚽ {goals}
                                  </span>
                                )}
                                <FutCard
                                  player={player}
                                  size="xs"
                                  onClick={() => setSelectedPlayer(player)}
                                />
                              </div>
                            );
                          })
                        ) : (
                          <p className="text-xs text-gray-500 px-1">
                            Sin jugadores en {col.name}.
                          </p>
                        )}
                      </div>

                      {/* Self-Service Join / Switch / Leave ONLY while signup_open */}
                      {!isPlayed && currentPlayer && (
                        <div className="pt-1 mt-auto">
                          {isInThisTeam ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleLeave(match.id)}
                              className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2.5 text-xs font-bold text-red-300 hover:bg-red-500/25 transition disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <UserMinus size={14} />
                              )}
                              Desapuntarme
                            </button>
                          ) : isInOtherTeam ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleJoinOrSwitch(
                                  match.id,
                                  col.side,
                                  col.name,
                                  maxPlayers
                                )
                              }
                              className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-xs font-bold text-white hover:border-amber-400 hover:text-amber-300 transition disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <ArrowLeftRight size={14} />
                              )}
                              {`Cambiarme a ${col.name}`}
                            </button>
                          ) : !isFull ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleJoinOrSwitch(
                                  match.id,
                                  col.side,
                                  col.name,
                                  maxPlayers
                                )
                              }
                              className={`w-full flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition active:scale-[0.98] disabled:opacity-50 ${col.joinBtn}`}
                            >
                              {isBusy ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <UserPlus size={14} />
                              )}
                              {`Apuntarme a ${col.name}`}
                            </button>
                          ) : (
                            <div className="rounded-xl border border-[#1F2937] bg-[#090D16]/70 px-3 py-2.5 text-center text-[11px] font-semibold text-gray-400">
                              Cupo completo ({roster.length}/{maxPlayers})
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Public Waitlist Section (only during open call-ups when full or non-empty) */}
              {!isPlayed && (isFull || waitlist.length > 0) && (
                <div className="rounded-2xl border border-amber-500/30 bg-[#090D16] p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <ListOrdered size={16} className="text-amber-400 shrink-0" />
                        <h3 className="font-fut text-lg font-extrabold uppercase text-white">
                          Lista de Espera por Orden de Llegada ({waitlist.length})
                        </h3>
                      </div>
                      <p className="text-[11px] text-gray-400 mt-0.5">
                        Si un titular se desapunta, el{" "}
                        <strong className="text-amber-300">#1</strong> entra
                        automáticamente en su lugar y recibe aviso por correo.
                      </p>
                    </div>

                    {currentPlayer && !myEntry && (
                      <div className="w-full sm:w-auto">
                        {myWaitlistEntry ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleLeave(match.id)}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 px-3.5 py-2.5 text-xs font-bold text-red-300 hover:bg-red-500/25 transition disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <UserMinus size={14} />
                            )}
                            Salir de la cola (#{myWaitlistEntry.position})
                          </button>
                        ) : isFull ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleJoinWaitlist(match.id)}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-300 active:scale-95 transition disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <UserPlus size={14} />
                            )}
                            Apuntarme a la Lista de Espera
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {waitlist.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {waitlist.map((w) => {
                        const isMe = currentPlayer?.id === w.player_id;
                        return (
                          <button
                            type="button"
                            key={w.id}
                            onClick={() => setSelectedPlayer(w.player)}
                            className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                              isMe
                                ? "border-emerald-400/50 bg-emerald-500/10"
                                : w.position === 1
                                ? "border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15"
                                : "border-[#1F2937] bg-[#111827] hover:border-gray-600"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-fut text-sm font-extrabold ${
                                  w.position === 1
                                    ? "bg-amber-400 text-slate-950"
                                    : "bg-[#090D16] border border-[#1F2937] text-amber-400"
                                }`}
                              >
                                #{w.position}
                              </span>
                              <div className="truncate">
                                <div className="text-xs font-bold text-white truncate">
                                  {w.player.nickname}
                                  {isMe ? " (Tú)" : ""}
                                </div>
                                <div className="text-[10px] text-gray-400">
                                  {w.player.position} · Media {w.player.overall}
                                </div>
                              </div>
                            </div>
                            <span
                              title="Hora exacta de llegada registrada en servidor"
                              className="inline-flex items-center gap-1 rounded-lg bg-[#090D16] border border-[#1F2937] px-2 py-0.5 text-[10px] font-mono text-gray-300 shrink-0 ml-2"
                            >
                              <Clock size={10} className="text-amber-400" />
                              {formatArrivalTime(w.joined_at)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-500">
                      Nadie en lista de espera todavía. Sé el primero en
                      apuntarte por si se libera un hueco.
                    </p>
                  )}
                </div>
              )}
            </section>
          );
        })
      ) : (
        <section className="rounded-3xl border border-[#1F2937] bg-[#111827] p-8 text-center space-y-3">
          <p className="text-gray-400">
            No hay ninguna convocatoria ni partido en curso pendiente de cierre.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link
              href="/stats"
              className="inline-flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/20"
            >
              Ver Historial y Rankings
            </Link>
            {isAdmin && (
              <Link
                href="/admin/matches/new"
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                Crear Nueva Pachanga
              </Link>
            )}
          </div>
        </section>
      )}

      <PlayerCardModal
        player={selectedPlayer}
        stats={selectedPlayer ? getPlayerCareerStats(selectedPlayer.id) : null}
        onClose={() => setSelectedPlayer(null)}
      />
    </div>
  );
}
