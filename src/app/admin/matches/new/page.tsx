"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  Bell,
  CalendarPlus,
  Check,
  CheckCircle2,
  Scale,
  Send,
  Users,
} from "lucide-react";
import { useFutStore } from "@/lib/store";
import { balanceTeams } from "@/lib/team-balancer";
import { sendNotification } from "@/lib/notify-client";
import { TEAM_COLOR_LIST, TEAM_COLORS, type TeamColorId } from "@/types/fut";

function formatLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function NewMatchPage() {
  const router = useRouter();
  const { hydrated, isAdmin, players, createMatch } = useFutStore();

  const futureDefaultDate = useMemo(() => {
    const d = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    d.setHours(20, 30, 0, 0);
    return formatLocalInput(d);
  }, []);

  const yesterdayDefaultDate = useMemo(() => {
    const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
    d.setHours(20, 30, 0, 0);
    return formatLocalInput(d);
  }, []);

  const [mode, setMode] = useState<"upcoming" | "played">("upcoming");
  const [maxPlayers, setMaxPlayers] = useState(14);
  const [matchDate, setMatchDate] = useState(futureDefaultDate);
  const [location, setLocation] = useState(
    "Polideportivo Municipal Canal — Campo 2"
  );
  const [teamAName, setTeamAName] = useState("Equipo Claro");
  const [teamBName, setTeamBName] = useState("Equipo Oscuro");
  const [teamAColor, setTeamAColor] = useState<TeamColorId>("white");
  const [teamBColor, setTeamBColor] = useState<TeamColorId>("black");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [teamAIds, setTeamAIds] = useState<string[]>([]);
  const [teamBIds, setTeamBIds] = useState<string[]>([]);
  const [notifyByEmail, setNotifyByEmail] = useState(true);
  const [capError, setCapError] = useState<string | null>(null);

  useEffect(() => {
    if (hydrated && !isAdmin) {
      router.replace("/admin/login");
    }
  }, [hydrated, isAdmin, router]);

  if (!hydrated || !isAdmin) return null;

  const switchMode = (nextMode: "upcoming" | "played") => {
    setMode(nextMode);
    setCapError(null);
    if (nextMode === "played") {
      setMatchDate(yesterdayDefaultDate);
      setNotifyByEmail(false);
    } else {
      setMatchDate(futureDefaultDate);
      setNotifyByEmail(true);
    }
  };

  const handleChangeMaxPlayers = (cap: number) => {
    if (selectedIds.length > cap) {
      setCapError(
        `Ya tienes ${selectedIds.length} jugadores seleccionados. Desmarca ${
          selectedIds.length - cap
        } antes de bajar el cupo a ${cap}.`
      );
      return;
    }
    setCapError(null);
    setMaxPlayers(cap);
  };

  const assignPlayerToTeam = (id: string, team: "A" | "B") => {
    setCapError(null);
    const alreadySelected = selectedIds.includes(id);
    if (!alreadySelected && selectedIds.length >= maxPlayers) {
      setCapError(
        `Cupo máximo alcanzado (${maxPlayers}/${maxPlayers}). Desmarca a otro jugador o sube el cupo de plazas.`
      );
      return;
    }
    if (!alreadySelected) {
      setSelectedIds((prev) => [...prev, id]);
    }
    if (team === "A") {
      setTeamBIds((prev) => prev.filter((x) => x !== id));
      setTeamAIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    } else {
      setTeamAIds((prev) => prev.filter((x) => x !== id));
      setTeamBIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
  };

  const unselectPlayer = (id: string) => {
    setCapError(null);
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    setTeamAIds((prev) => prev.filter((x) => x !== id));
    setTeamBIds((prev) => prev.filter((x) => x !== id));
  };

  const togglePlayerAuto = (id: string) => {
    if (selectedIds.includes(id)) {
      unselectPlayer(id);
      return;
    }
    if (selectedIds.length >= maxPlayers) {
      setCapError(
        `Cupo máximo alcanzado (${maxPlayers}/${maxPlayers}). Desmarca a alguien si quieres cambiarlo.`
      );
      return;
    }
    setCapError(null);
    const defaultSide: "A" | "B" =
      teamAIds.length <= teamBIds.length ? "A" : "B";
    assignPlayerToTeam(id, defaultSide);
  };

  const handleAutoBalance = () => {
    const chosen = players.filter((p) => selectedIds.includes(p.id));
    const result = balanceTeams(chosen);
    setTeamAIds(result.teamA.map((p) => p.id));
    setTeamBIds(result.teamB.map((p) => p.id));
  };

  const movePlayer = (playerId: string, from: "A" | "B") => {
    if (from === "A") {
      setTeamAIds((prev) => prev.filter((id) => id !== playerId));
      setTeamBIds((prev) => [...prev, playerId]);
    } else {
      setTeamBIds((prev) => prev.filter((id) => id !== playerId));
      setTeamAIds((prev) => [...prev, playerId]);
    }
  };

  const teamAPlayers = teamAIds
    .map((id) => players.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const teamBPlayers = teamBIds
    .map((id) => players.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  const avgA = teamAPlayers.length
    ? Math.round(
        (teamAPlayers.reduce((acc, p) => acc + p.overall, 0) /
          teamAPlayers.length) *
          10
      ) / 10
    : 0;
  const avgB = teamBPlayers.length
    ? Math.round(
        (teamBPlayers.reduce((acc, p) => acc + p.overall, 0) /
          teamBPlayers.length) *
          10
      ) / 10
    : 0;

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();

    let finalA = teamAIds;
    let finalB = teamBIds;

    if (finalA.length === 0 && finalB.length === 0 && selectedIds.length > 0) {
      const balanced = balanceTeams(
        players.filter((p) => selectedIds.includes(p.id))
      );
      finalA = balanced.teamA.map((p) => p.id);
      finalB = balanced.teamB.map((p) => p.id);
    }

    const created = createMatch({
      status: mode === "played" ? "voting_open" : "scheduled",
      max_players: maxPlayers,
      match_date: new Date(matchDate).toISOString(),
      location,
      team_a_name: teamAName,
      team_b_name: teamBName,
      team_a_color: teamAColor,
      team_b_color: teamBColor,
      teamAPlayerIds: finalA,
      teamBPlayerIds: finalB,
    });

    if (notifyByEmail) {
      const recipients = players
        .filter((p) => p.notify_emails !== false && Boolean(p.email))
        .map((p) => p.email as string);

      if (recipients.length > 0) {
        void sendNotification({
          type: "new_match",
          recipients,
          matchDate: created.match_date,
          location: created.location,
          teamAName: created.team_a_name,
          teamBName: created.team_b_name,
          maxPlayers: created.max_players ?? 14,
        });
      }
    }

    router.push(`/admin/matches/${created.id}`);
  };

  return (
    <div className="space-y-5 pb-6">
      <div>
        <Link
          href="/admin"
          className="inline-flex items-center gap-1 text-xs font-semibold text-gray-400 hover:text-amber-400 mb-1"
        >
          <ArrowLeft size={14} /> Volver al Panel
        </Link>
        <h1 className="font-fut text-3xl font-extrabold uppercase text-white">
          {mode === "upcoming"
            ? "Nueva Convocatoria"
            : "Registrar Partido Ya Jugado"}
        </h1>
        <p className="text-xs text-gray-400 mt-0.5">
          {mode === "upcoming"
            ? "Quedará abierto en Inicio por orden de llegada hasta la hora del partido."
            : "Crea directamente el partido como jugado con votaciones MVP abiertas y pasa a anotar goles y asistencias."}
        </p>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-2xl border border-[#1F2937] bg-[#111827] p-1.5">
        <button
          type="button"
          onClick={() => switchMode("upcoming")}
          className={`flex items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-bold transition ${
            mode === "upcoming"
              ? "bg-amber-500 text-slate-950"
              : "text-gray-400 hover:text-white"
          }`}
        >
          <CalendarPlus size={15} />
          Próxima Convocatoria (Abierta)
        </button>
        <button
          type="button"
          onClick={() => switchMode("played")}
          className={`flex items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-bold transition ${
            mode === "played"
              ? "bg-emerald-500 text-slate-950"
              : "text-gray-400 hover:text-white"
          }`}
        >
          <CheckCircle2 size={15} />
          Partido Ya Jugado (Abrir Votaciones)
        </button>
      </div>

      <form onSubmit={handlePublish} className="space-y-5">
        {/* Match Details */}
        <section className="rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-gray-300">
                Fecha y hora del partido
              </label>
              <input
                type="datetime-local"
                required
                value={matchDate}
                onChange={(e) => setMatchDate(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-gray-300">
                Ubicación / Campo
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-gray-300 flex items-center gap-2">
                <span>Nombre y color — Equipo A</span>
                <span
                  className="inline-block h-3.5 w-3.5 rounded-full border border-white/40"
                  style={{ backgroundColor: TEAM_COLORS[teamAColor].hex }}
                />
              </label>
              <input
                type="text"
                value={teamAName}
                onChange={(e) => setTeamAName(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1F2937] bg-[#090D16] p-2.5">
                {TEAM_COLOR_LIST.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setTeamAColor(c.id)}
                    style={{ backgroundColor: c.hex }}
                    className={`h-7 w-7 rounded-full border transition ${
                      teamAColor === c.id
                        ? "ring-2 ring-amber-400 ring-offset-2 ring-offset-[#090D16] scale-110 border-white"
                        : "border-white/30 opacity-75 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-gray-300 flex items-center gap-2">
                <span>Nombre y color — Equipo B</span>
                <span
                  className="inline-block h-3.5 w-3.5 rounded-full border border-white/40"
                  style={{ backgroundColor: TEAM_COLORS[teamBColor].hex }}
                />
              </label>
              <input
                type="text"
                value={teamBName}
                onChange={(e) => setTeamBName(e.target.value)}
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 text-base sm:text-sm text-white focus:border-amber-500 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1F2937] bg-[#090D16] p-2.5">
                {TEAM_COLOR_LIST.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setTeamBColor(c.id)}
                    style={{ backgroundColor: c.hex }}
                    className={`h-7 w-7 rounded-full border transition ${
                      teamBColor === c.id
                        ? "ring-2 ring-amber-400 ring-offset-2 ring-offset-[#090D16] scale-110 border-white"
                        : "border-white/30 opacity-75 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="text-xs font-semibold text-gray-300">
              Cupo máximo estricto del partido
            </label>
            <div className="flex flex-wrap gap-2">
              {[10, 12, 14, 16, 22].map((cap) => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => handleChangeMaxPlayers(cap)}
                  className={`rounded-xl px-3.5 py-2 font-fut text-sm font-bold transition ${
                    maxPlayers === cap
                      ? "bg-amber-500 text-slate-950"
                      : "bg-[#090D16] border border-[#1F2937] text-gray-300"
                  }`}
                >
                  {cap} ({cap / 2}v{cap / 2})
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start sm:items-center gap-2.5 rounded-2xl border border-[#1F2937] bg-[#090D16] p-3 text-xs text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={notifyByEmail}
              onChange={(e) => setNotifyByEmail(e.target.checked)}
              className="mt-0.5 sm:mt-0 h-4 w-4 rounded accent-amber-500 shrink-0"
            />
            <span>
              <Bell size={13} className="inline mr-1 text-amber-400 -mt-0.5" />
              Enviar correo de nueva convocatoria a los jugadores suscritos
              {mode === "played" && (
                <span className="text-gray-500">
                  {" "}
                  (desactivado por defecto al registrar un partido ya jugado)
                </span>
              )}
            </span>
          </label>
        </section>

        {/* Players Selection with Direct Team A / Team B Assignment */}
        <section className="rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-fut text-xl font-extrabold uppercase text-white flex items-center gap-2">
                <Users size={18} className="text-amber-400" />
                {mode === "played"
                  ? `Alineación que jugó (${selectedIds.length}/${maxPlayers})`
                  : `Pre-inscritos opcionales (${selectedIds.length}/${maxPlayers})`}
              </h2>
              <p className="text-xs text-gray-400">
                {mode === "played"
                  ? "Asigna cada jugador a A o B respetando el cupo. En el siguiente paso podrás anotar los goles."
                  : "Déjalo vacío para que se apunten todos por orden de llegada, o asigna ya a los fijos."}
              </p>
            </div>

            {selectedIds.length >= 2 && (
              <button
                type="button"
                onClick={handleAutoBalance}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 active:scale-95 transition"
              >
                <Scale size={14} />
                Autobalancear
              </button>
            )}
          </div>

          {capError && (
            <div className="flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/15 px-3.5 py-2.5 text-xs text-red-300">
              <AlertCircle size={15} className="shrink-0" />
              <span>{capError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {players.map((p) => {
              const inA = teamAIds.includes(p.id);
              const inB = teamBIds.includes(p.id);
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 gap-2 transition ${
                    inA
                      ? "border-sky-500/50 bg-sky-500/10"
                      : inB
                      ? "border-amber-500/50 bg-amber-500/10"
                      : "border-[#1F2937] bg-[#090D16]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => togglePlayerAuto(p.id)}
                    className="flex items-center gap-2 min-w-0 text-left flex-1"
                  >
                    <div className="truncate">
                      <div className="text-xs font-bold text-white truncate">
                        {p.nickname}
                      </div>
                      <div className="text-[10px] text-gray-400">
                        {p.position} · Media {p.overall}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        inA ? unselectPlayer(p.id) : assignPlayerToTeam(p.id, "A")
                      }
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                        inA
                          ? "bg-sky-500 text-slate-950"
                          : "border border-sky-500/35 bg-sky-500/10 text-sky-300"
                      }`}
                    >
                      {inA ? (
                        <span className="inline-flex items-center gap-0.5">
                          <Check size={11} /> A
                        </span>
                      ) : (
                        "+ A"
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        inB ? unselectPlayer(p.id) : assignPlayerToTeam(p.id, "B")
                      }
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                        inB
                          ? "bg-amber-500 text-slate-950"
                          : "border border-amber-500/35 bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {inB ? (
                        <span className="inline-flex items-center gap-0.5">
                          <Check size={11} /> B
                        </span>
                      ) : (
                        "+ B"
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Preview if players assigned */}
        {(teamAPlayers.length > 0 || teamBPlayers.length > 0) && (
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                side: "A" as const,
                name: teamAName,
                avg: avgA,
                list: teamAPlayers,
                accent: "border-sky-500/35",
                badge: "bg-sky-500/20 text-sky-300",
              },
              {
                side: "B" as const,
                name: teamBName,
                avg: avgB,
                list: teamBPlayers,
                accent: "border-amber-500/35",
                badge: "bg-amber-500/20 text-amber-300",
              },
            ].map((col) => (
              <div
                key={col.side}
                className={`rounded-3xl border bg-[#111827] p-4 space-y-3 ${col.accent}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-fut text-xl font-extrabold uppercase text-white truncate">
                    {col.name} ({col.list.length})
                  </h3>
                  <span
                    className={`rounded-xl px-2.5 py-0.5 font-fut text-sm font-extrabold shrink-0 ${col.badge}`}
                  >
                    MEDIA {col.avg}
                  </span>
                </div>

                <div className="space-y-2">
                  {col.list.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-xl bg-[#090D16] border border-[#1F2937] px-3 py-2 gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-fut text-lg font-extrabold text-amber-400 w-6 shrink-0">
                          {p.overall}
                        </span>
                        <div className="truncate">
                          <div className="text-xs font-bold text-white truncate">
                            {p.nickname}
                          </div>
                          <div className="text-[10px] text-gray-500 truncate">
                            {p.position} · {p.name}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => movePlayer(p.id, col.side)}
                        className="rounded-xl border border-[#1F2937] px-2.5 py-1.5 text-[11px] font-semibold text-gray-300 hover:border-amber-400 hover:text-amber-300 flex items-center gap-1 shrink-0"
                      >
                        <ArrowLeftRight size={12} />{" "}
                        {col.side === "A" ? "→ B" : "→ A"}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        )}

        <button
          type="submit"
          className={`w-full flex items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-sm font-extrabold text-slate-950 active:scale-[0.99] transition ${
            mode === "played"
              ? "bg-emerald-500 hover:bg-emerald-400"
              : "bg-amber-500 hover:bg-amber-400"
          }`}
        >
          <Send size={16} />
          {mode === "played"
            ? "Guardar Equipos y Pasar a Anotar Goles (Votación Abierta)"
            : "Publicar Convocatoria"}
        </button>
      </form>
    </div>
  );
}
