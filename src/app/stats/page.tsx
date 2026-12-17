"use client";

import React, { useMemo, useState } from "react";
import {
  Award,
  Calendar,
  ChevronRight,
  Crown,
  Flame,
  Search,
  Shield,
  Sparkles,
  Star,
  Target,
  Trophy,
  Wand2,
  X,
} from "lucide-react";
import { useFutStore } from "@/lib/store";
import { FutCard } from "@/components/fut/FutCard";
import { PlayerCardModal } from "@/components/fut/PlayerCardModal";
import {
  specialCardToPlayer,
  type Player,
  type SpecialCardRecord,
  type SpecialCardTier,
} from "@/types/fut";

interface RankingRow {
  player: Player;
  metric: string;
  secondary: string;
}

interface RankingDefinition {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  accent: string;
  topRows: RankingRow[];
  allRows: RankingRow[];
}

const GALLERY_FILTERS: { id: "all" | SpecialCardTier; label: string }[] = [
  { id: "all", label: "Todas" },
  { id: "totw", label: "IF / TOTW" },
  { id: "tots", label: "TOTY / TOTS" },
  { id: "icon", label: "Leyenda / ICON" },
];

export default function StatsPage() {
  const {
    players,
    matches,
    specialCards,
    getMatchPlayers,
    getPlayerById,
    getPlayerCareerStats,
  } = useFutStore();

  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [selectedSpecialCard, setSelectedSpecialCard] =
    useState<SpecialCardRecord | null>(null);
  const [activeRankingId, setActiveRankingId] = useState<string | null>(null);
  const [rankingSearch, setRankingSearch] = useState("");
  const [galleryFilter, setGalleryFilter] = useState<"all" | SpecialCardTier>(
    "all"
  );

  const enrichedPlayers = useMemo(
    () =>
      players.map((p) => ({
        player: p,
        stats: getPlayerCareerStats(p.id),
      })),
    [players, getPlayerCareerStats]
  );

  const rankings = useMemo<RankingDefinition[]>(() => {
    const byGoals = [...enrichedPlayers].sort(
      (a, b) =>
        b.stats.goals - a.stats.goals ||
        b.stats.assists - a.stats.assists ||
        b.player.overall - a.player.overall ||
        a.player.nickname.localeCompare(b.player.nickname)
    );

    const byAssists = [...enrichedPlayers].sort(
      (a, b) =>
        b.stats.assists - a.stats.assists ||
        b.stats.goals - a.stats.goals ||
        b.player.overall - a.player.overall ||
        a.player.nickname.localeCompare(b.player.nickname)
    );

    const byGA = [...enrichedPlayers].sort((a, b) => {
      const gaA = a.stats.goals + a.stats.assists;
      const gaB = b.stats.goals + b.stats.assists;
      return (
        gaB - gaA ||
        b.stats.goals - a.stats.goals ||
        b.player.overall - a.player.overall ||
        a.player.nickname.localeCompare(b.player.nickname)
      );
    });

    const byMvp = [...enrichedPlayers].sort(
      (a, b) =>
        b.stats.mvpAwards - a.stats.mvpAwards ||
        b.player.overall - a.player.overall ||
        b.stats.goals - a.stats.goals ||
        a.player.nickname.localeCompare(b.player.nickname)
    );

    const byWinRateAll = [...enrichedPlayers].sort((a, b) => {
      const playedA = a.stats.matchesPlayed > 0 ? 1 : 0;
      const playedB = b.stats.matchesPlayed > 0 ? 1 : 0;
      return (
        playedB - playedA ||
        b.stats.winRate - a.stats.winRate ||
        b.stats.wins - a.stats.wins ||
        b.stats.matchesPlayed - a.stats.matchesPlayed ||
        b.player.overall - a.player.overall ||
        a.player.nickname.localeCompare(b.player.nickname)
      );
    });
    const byWinRateTop = byWinRateAll.filter((x) => x.stats.matchesPlayed > 0);

    const byOverall = [...enrichedPlayers].sort(
      (a, b) =>
        b.player.overall - a.player.overall ||
        (b.player.performance_bonus ?? 0) - (a.player.performance_bonus ?? 0) ||
        b.stats.goals - a.stats.goals ||
        a.player.nickname.localeCompare(b.player.nickname)
    );

    const mapGoals = (x: (typeof enrichedPlayers)[number]): RankingRow => ({
      player: x.player,
      metric: `${x.stats.goals} ${x.stats.goals === 1 ? "gol" : "goles"}`,
      secondary: `${x.stats.matchesPlayed} PJ · ${x.stats.assists} asist.`,
    });

    const mapAssists = (x: (typeof enrichedPlayers)[number]): RankingRow => ({
      player: x.player,
      metric: `${x.stats.assists} asist.`,
      secondary: `${x.stats.matchesPlayed} PJ · ${x.stats.goals} goles`,
    });

    const mapGA = (x: (typeof enrichedPlayers)[number]): RankingRow => ({
      player: x.player,
      metric: `${x.stats.goals + x.stats.assists} G+A`,
      secondary: `${x.stats.goals}G · ${x.stats.assists}A · ${x.stats.matchesPlayed} PJ`,
    });

    const mapMvp = (x: (typeof enrichedPlayers)[number]): RankingRow => ({
      player: x.player,
      metric: `${x.stats.mvpAwards} MVP`,
      secondary: `Media ${x.player.overall} · ${x.stats.matchesPlayed} PJ`,
    });

    const mapWinRate = (x: (typeof enrichedPlayers)[number]): RankingRow => ({
      player: x.player,
      metric: x.stats.matchesPlayed > 0 ? `${x.stats.winRate}%` : "—",
      secondary:
        x.stats.matchesPlayed > 0
          ? `${x.stats.wins}/${x.stats.matchesPlayed} victorias`
          : "0 PJ todavía",
    });

    const mapOverall = (x: (typeof enrichedPlayers)[number]): RankingRow => {
      const bonus = x.player.performance_bonus ?? 0;
      const base = x.player.base_overall ?? x.player.overall;
      const bonusStr = bonus === 0 ? "0" : bonus > 0 ? `+${bonus}` : `${bonus}`;
      return {
        player: x.player,
        metric: `${x.player.overall} OVR`,
        secondary: `Base ${base} · Forma ${bonusStr} · ${x.player.position}`,
      };
    };

    return [
      {
        id: "pichichi",
        title: "Pichichi",
        subtitle: "Máximo goleador histórico",
        icon: Target,
        accent: "text-emerald-400",
        topRows: byGoals.slice(0, 3).map(mapGoals),
        allRows: byGoals.map(mapGoals),
      },
      {
        id: "assists",
        title: "Máximo Asistente",
        subtitle: "Más pases de gol",
        icon: Wand2,
        accent: "text-cyan-400",
        topRows: byAssists.slice(0, 3).map(mapAssists),
        allRows: byAssists.map(mapAssists),
      },
      {
        id: "ga",
        title: "Goles + Asistencias",
        subtitle: "Participación directa en gol",
        icon: Flame,
        accent: "text-orange-400",
        topRows: byGA.slice(0, 3).map(mapGA),
        allRows: byGA.map(mapGA),
      },
      {
        id: "mvp",
        title: "Rey del MVP",
        subtitle: "Más veces mejor jugador",
        icon: Award,
        accent: "text-amber-400",
        topRows: byMvp.slice(0, 3).map(mapMvp),
        allRows: byMvp.map(mapMvp),
      },
      {
        id: "talisman",
        title: "Talismán",
        subtitle: "Mayor % de victorias",
        icon: Shield,
        accent: "text-sky-400",
        topRows: (byWinRateTop.length > 0 ? byWinRateTop : byWinRateAll)
          .slice(0, 3)
          .map(mapWinRate),
        allRows: byWinRateAll.map(mapWinRate),
      },
      {
        id: "overall",
        title: "Top Media",
        subtitle: "Mejores cartas del club (OVR)",
        icon: Star,
        accent: "text-yellow-400",
        topRows: byOverall.slice(0, 3).map(mapOverall),
        allRows: byOverall.map(mapOverall),
      },
    ];
  }, [enrichedPlayers]);

  const activeRanking = useMemo(
    () => rankings.find((r) => r.id === activeRankingId) ?? null,
    [rankings, activeRankingId]
  );

  const filteredModalRows = useMemo(() => {
    if (!activeRanking) return [];
    const q = rankingSearch.trim().toLowerCase();
    return activeRanking.allRows
      .map((row, index) => ({ ...row, rank: index + 1 }))
      .filter(
        (item) =>
          !q ||
          item.player.nickname.toLowerCase().includes(q) ||
          item.player.name.toLowerCase().includes(q) ||
          item.player.position.toLowerCase().includes(q)
      );
  }, [activeRanking, rankingSearch]);

  // Combine persisted historical special_cards with fallback for any finished match MVP if special_cards is empty in local demo mode
  const galleryCards = useMemo<SpecialCardRecord[]>(() => {
    const sorted = [...specialCards].sort(
      (a, b) =>
        new Date(b.awarded_at).getTime() - new Date(a.awarded_at).getTime()
    );
    if (sorted.length > 0) return sorted;

    // Fallback when running offline without Supabase special_cards table
    const finishedWithMvp = [...matches]
      .filter((m) => m.status === "finished" && m.mvp_player_id)
      .sort(
        (a, b) =>
          new Date(a.match_date).getTime() - new Date(b.match_date).getTime()
      );
    return finishedWithMvp
      .map((m, idx): SpecialCardRecord | null => {
        const p = getPlayerById(m.mvp_player_id);
        if (!p) return null;
        return {
          id: `fallback-if-${m.id}`,
          player_id: p.id,
          match_id: m.id,
          card_tier: "totw",
          edition_label: `IF · Jornada ${idx + 1}`,
          overall_snapshot: p.overall,
          name_snapshot: p.name,
          nickname_snapshot: p.nickname,
          position_snapshot: p.position,
          avatar_url_snapshot: p.avatar_url,
          pace: p.pace,
          shooting: p.shooting,
          passing: p.passing,
          dribbling: p.dribbling,
          defending: p.defending,
          physical: p.physical,
          playstyles: p.playstyles.includes("mvp")
            ? p.playstyles
            : [...p.playstyles.slice(0, 2), "mvp"],
          reason: `MVP · ${m.location} (${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name})`,
          awarded_at: m.match_date,
        };
      })
      .filter((x): x is SpecialCardRecord => Boolean(x))
      .reverse();
  }, [specialCards, matches, getPlayerById]);

  const galleryCounts = useMemo(() => {
    const counts: Record<"all" | SpecialCardTier, number> = {
      all: galleryCards.length,
      totw: 0,
      tots: 0,
      icon: 0,
    };
    for (const c of galleryCards) {
      counts[c.card_tier] = (counts[c.card_tier] ?? 0) + 1;
    }
    return counts;
  }, [galleryCards]);

  const filteredGalleryCards = useMemo(
    () =>
      galleryFilter === "all"
        ? galleryCards
        : galleryCards.filter((c) => c.card_tier === galleryFilter),
    [galleryCards, galleryFilter]
  );

  const finishedMatches = useMemo(
    () =>
      matches
        .filter((m) => m.status === "finished")
        .sort(
          (a, b) =>
            new Date(b.match_date).getTime() - new Date(a.match_date).getTime()
        ),
    [matches]
  );

  const modalPlayer = selectedSpecialCard
    ? specialCardToPlayer(selectedSpecialCard)
    : selectedPlayer;
  const modalStats = selectedSpecialCard
    ? getPlayerCareerStats(selectedSpecialCard.player_id)
    : selectedPlayer
    ? getPlayerCareerStats(selectedPlayer.id)
    : null;
  const modalEditionContext = selectedSpecialCard
    ? {
        label: selectedSpecialCard.edition_label,
        reason: selectedSpecialCard.reason,
        awardedAt: selectedSpecialCard.awarded_at,
      }
    : null;

  return (
    <div className="space-y-8 pb-6">
      {/* Header */}
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
          Salón de la Fama
        </p>
        <h1 className="font-fut text-3xl sm:text-4xl font-extrabold uppercase tracking-wide text-white">
          Rankings e Historial
        </h1>
        <p className="text-xs sm:text-sm text-gray-400 mt-1">
          Clasificaciones completas de los {players.length} jugadores con carta,
          vitrina histórica de cartas especiales e historial de jornadas.
        </p>
      </div>

      {/* 6 Podium Cards with "Ver más" */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {rankings.map((pod) => {
          const Icon = pod.icon;
          return (
            <div
              key={pod.id}
              className="flex flex-col justify-between rounded-3xl border border-[#1F2937] bg-[#111827] p-4 sm:p-5 space-y-4"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#090D16] border border-[#1F2937]">
                      <Icon size={20} className={pod.accent} />
                    </div>
                    <div className="min-w-0">
                      <h2 className="font-fut text-xl font-extrabold uppercase text-white leading-none truncate">
                        {pod.title}
                      </h2>
                      <p className="text-[11px] text-gray-400 mt-0.5 truncate">
                        {pod.subtitle}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  {pod.topRows.length > 0 ? (
                    pod.topRows.map((row, idx) => (
                      <button
                        key={row.player.id}
                        type="button"
                        onClick={() => {
                          setSelectedSpecialCard(null);
                          setSelectedPlayer(row.player);
                        }}
                        className={`w-full flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition ${
                          idx === 0
                            ? "bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/15"
                            : "bg-[#090D16] border border-[#1F2937] hover:border-gray-600"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`font-fut text-lg font-extrabold w-5 text-center shrink-0 ${
                              idx === 0
                                ? "text-amber-400"
                                : idx === 1
                                ? "text-gray-300"
                                : "text-amber-700"
                            }`}
                          >
                            #{idx + 1}
                          </span>
                          <div className="truncate">
                            <div className="text-sm font-bold text-white truncate">
                              {row.player.nickname}
                            </div>
                            <div className="text-[11px] text-gray-500 truncate">
                              {row.player.name}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`font-fut text-base font-extrabold shrink-0 ml-2 ${pod.accent}`}
                        >
                          {row.metric}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="text-xs text-gray-500 py-3 text-center">
                      Sin datos todavía
                    </p>
                  )}
                </div>
              </div>

              {pod.allRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setRankingSearch("");
                    setActiveRankingId(pod.id);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-xs font-bold text-gray-200 hover:border-amber-500/45 hover:text-amber-300 active:scale-[0.99] transition"
                >
                  <span>Ver más ({pod.allRows.length})</span>
                  <ChevronRight size={14} />
                </button>
              )}
            </div>
          );
        })}
      </section>

      {/* Galería Histórica de Cartas Especiales (IF / TOTW, TOTY / TOTS, ICON) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-amber-400" />
              <h2 className="font-fut text-2xl sm:text-3xl font-extrabold uppercase text-white">
                Galería de Cartas Especiales ({galleryCards.length})
              </h2>
            </div>
            <p className="text-xs text-gray-400 mt-0.5">
              Histórico inmutable de cartas IF (MVP), TOTY/TOTS y Leyendas
              otorgadas en el club. Toca cualquiera para verla en 3D y descargarla.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {GALLERY_FILTERS.map((f) => {
              const active = galleryFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setGalleryFilter(f.id)}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? "bg-amber-400 text-slate-950 shadow-sm shadow-amber-500/30"
                      : "bg-[#111827] border border-[#1F2937] text-gray-300 hover:border-amber-500/40"
                  }`}
                >
                  {f.label} ({galleryCounts[f.id]})
                </button>
              );
            })}
          </div>
        </div>

        {filteredGalleryCards.length === 0 ? (
          <div className="rounded-3xl border border-[#1F2937] bg-[#111827] p-8 text-center text-sm text-gray-400">
            Todavía no hay cartas especiales en esta categoría.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {filteredGalleryCards.map((card) => {
              const snapshotPlayer = specialCardToPlayer(card);
              const dateLabel = new Date(card.awarded_at).toLocaleDateString(
                "es-ES",
                { day: "numeric", month: "short", year: "numeric" }
              );
              return (
                <div
                  key={card.id}
                  className="flex flex-col items-center rounded-3xl border border-[#1F2937] bg-[#111827] p-3 sm:p-4 hover:border-amber-500/45 transition space-y-2.5"
                >
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-300 truncate">
                      <Crown size={10} className="shrink-0" />
                      <span className="truncate">{card.edition_label}</span>
                    </span>
                    <span className="text-[10px] text-gray-400 shrink-0">
                      {dateLabel}
                    </span>
                  </div>

                  <FutCard
                    player={snapshotPlayer}
                    size="sm"
                    onClick={() => {
                      setSelectedPlayer(null);
                      setSelectedSpecialCard(card);
                    }}
                  />

                  <div className="w-full text-center space-y-0.5">
                    <div className="text-xs font-bold text-white truncate">
                      {card.nickname_snapshot}
                    </div>
                    {card.reason && (
                      <p className="text-[10px] text-gray-400 line-clamp-2 leading-snug">
                        {card.reason}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Finished Matches Chronological History */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Trophy size={18} className="text-amber-400" />
          <h2 className="font-fut text-2xl font-extrabold uppercase text-white">
            Historial de Partidos ({finishedMatches.length})
          </h2>
        </div>

        <div className="space-y-3">
          {finishedMatches.length === 0 ? (
            <div className="rounded-3xl border border-[#1F2937] bg-[#111827] p-8 text-center text-sm text-gray-400">
              Todavía no hay partidos finalizados en el historial.
            </div>
          ) : null}
          {finishedMatches.map((match) => {
            const roster = getMatchPlayers(match.id);
            const scorersA = roster.filter((r) => r.team === "A" && r.goals > 0);
            const scorersB = roster.filter((r) => r.team === "B" && r.goals > 0);
            const guestGoalsA = match.guest_goals_a ?? 0;
            const guestGoalsB = match.guest_goals_b ?? 0;
            const mvp = getPlayerById(match.mvp_player_id);

            return (
              <div
                key={match.id}
                className="rounded-3xl border border-[#1F2937] bg-[#111827] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
                  <span className="flex items-center gap-1.5">
                    <Calendar size={13} className="text-amber-400" />
                    {new Date(match.match_date).toLocaleDateString("es-ES", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                    {" · "}
                    {match.location}
                  </span>
                  {mvp && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSpecialCard(null);
                        setSelectedPlayer(mvp);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/35 px-3 py-1 text-xs font-bold text-amber-300 hover:bg-amber-500/25 transition"
                    >
                      <Crown size={13} /> MVP: {mvp.nickname}
                    </button>
                  )}
                </div>

                {/* Scoreline */}
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3">
                  <div className="text-right min-w-0">
                    <div className="font-fut text-lg sm:text-xl font-extrabold uppercase text-white break-words leading-tight">
                      {match.team_a_name}
                    </div>
                    <div className="mt-1 space-y-0.5 text-xs text-gray-400">
                      {scorersA.map((s) => (
                        <div key={s.id} className="truncate">
                          {s.player.nickname} ⚽{" "}
                          {s.goals > 1 ? `x${s.goals}` : ""}
                        </div>
                      ))}
                      {guestGoalsA > 0 && (
                        <div className="truncate text-amber-300/90">
                          Gatos ⚽ {guestGoalsA > 1 ? `x${guestGoalsA}` : ""}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[#090D16] border border-[#1F2937] px-3 sm:px-4 py-1.5 sm:py-2 font-fut text-2xl sm:text-3xl font-extrabold text-amber-400 whitespace-nowrap shrink-0">
                    {match.score_a} - {match.score_b}
                  </div>

                  <div className="text-left min-w-0">
                    <div className="font-fut text-lg sm:text-xl font-extrabold uppercase text-white break-words leading-tight">
                      {match.team_b_name}
                    </div>
                    <div className="mt-1 space-y-0.5 text-xs text-gray-400">
                      {scorersB.map((s) => (
                        <div key={s.id} className="truncate">
                          ⚽ {s.goals > 1 ? `x${s.goals} ` : ""}
                          {s.player.nickname}
                        </div>
                      ))}
                      {guestGoalsB > 0 && (
                        <div className="truncate text-amber-300/90">
                          ⚽ {guestGoalsB > 1 ? `x${guestGoalsB} ` : ""}Gatos
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Full Ranking Modal ("Ver más") */}
      {activeRanking && (
        <div
          onClick={() => setActiveRankingId(null)}
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-col w-full sm:max-w-lg max-h-[88vh] rounded-t-3xl sm:rounded-3xl border border-[#1F2937] bg-[#0B1120] shadow-2xl overflow-hidden"
          >
            {/* Sticky Modal Header */}
            <div className="p-4 sm:p-5 border-b border-[#1F2937] space-y-3 shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#111827] border border-[#1F2937]">
                    <activeRanking.icon
                      size={20}
                      className={activeRanking.accent}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
                      Ranking Completo · {activeRanking.allRows.length} jugadores
                    </p>
                    <h3 className="font-fut text-2xl font-extrabold uppercase text-white leading-tight truncate">
                      {activeRanking.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveRankingId(null)}
                  aria-label="Cerrar ranking completo"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1F2937] text-gray-300 hover:bg-gray-700 hover:text-white transition"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Search bar */}
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500"
                />
                <input
                  type="text"
                  value={rankingSearch}
                  onChange={(e) => setRankingSearch(e.target.value)}
                  placeholder="Buscar por mote, nombre o posición..."
                  className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] pl-9 pr-3.5 py-2 text-base sm:text-sm text-white placeholder-gray-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Scrollable Full Player List */}
            <div className="overflow-y-auto p-3 sm:p-4 space-y-2 flex-1">
              {filteredModalRows.length === 0 ? (
                <p className="py-8 text-center text-xs text-gray-400">
                  No se encontraron jugadores con «{rankingSearch}».
                </p>
              ) : (
                filteredModalRows.map((row) => {
                  const idx = row.rank - 1;
                  return (
                    <button
                      key={row.player.id}
                      type="button"
                      onClick={() => {
                        setSelectedSpecialCard(null);
                        setSelectedPlayer(row.player);
                      }}
                      className={`w-full flex items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-left transition ${
                        idx === 0
                          ? "bg-amber-500/10 border border-amber-500/35 hover:bg-amber-500/15"
                          : idx === 1
                          ? "bg-slate-400/10 border border-slate-400/25 hover:bg-slate-400/15"
                          : idx === 2
                          ? "bg-amber-700/10 border border-amber-700/30 hover:bg-amber-700/15"
                          : "bg-[#111827] border border-[#1F2937] hover:border-gray-600"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`font-fut text-lg font-extrabold w-7 text-center shrink-0 ${
                            idx === 0
                              ? "text-amber-400"
                              : idx === 1
                              ? "text-gray-200"
                              : idx === 2
                              ? "text-amber-600"
                              : "text-gray-500"
                          }`}
                        >
                          #{row.rank}
                        </span>

                        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#090D16] border border-[#1F2937]">
                          {row.player.avatar_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={row.player.avatar_url}
                              alt={row.player.nickname}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="font-fut text-lg font-extrabold text-amber-400">
                              {row.player.overall}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">
                            {row.player.nickname}
                          </div>
                          <div className="text-[11px] text-gray-400 truncate">
                            {row.player.name} · {row.secondary}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`font-fut text-base sm:text-lg font-extrabold shrink-0 ${activeRanking.accent}`}
                      >
                        {row.metric}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Interactive 3D FUT Card Modal (live player OR historical special card) */}
      <PlayerCardModal
        player={modalPlayer}
        stats={modalStats}
        editionContext={modalEditionContext}
        onClose={() => {
          setSelectedPlayer(null);
          setSelectedSpecialCard(null);
        }}
      />
    </div>
  );
}
