"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  computeOverall,
  isSpecialTier,
  standardTierFromOverall,
  type Match,
  type MatchPlayer,
  type MatchRating,
  type MatchVote,
  type MatchWaitlistEntry,
  type Player,
  type PlayerCareerStats,
  type PlayerRatingHistory,
  type Position,
  type SpecialCardRecord,
  type Subscriber,
  type TeamColorId,
} from "@/types/fut";
import {
  applyMatchProgression,
  type ProgressionChange,
} from "./progression";
import {
  computePlayerPerformanceBonus,
  resolveEffectiveCardTier,
  type PerformanceBonusBreakdown,
} from "./rating-bonus";
import { getEffectiveMatchPhase, isMatchPlayed } from "./match-phase";
import { isValidEmail } from "./validation";
import { balanceTeams } from "./team-balancer";

const STORAGE_KEY = "fut-pachangas-prod-v1";
const FINGERPRINT_KEY = "fut-pachangas-voter-fp";
const ADMIN_AUTH_KEY = "fut-pachangas-admin-auth";
const CURRENT_PLAYER_KEY = "fut-pachangas-current-player";

const DEFAULT_ADMIN_USER = "adminpachangas";
const DEFAULT_ADMIN_PASS = "FutPachangas22";

interface PersistedState {
  players: Player[];
  matches: Match[];
  matchPlayers: MatchPlayer[];
  matchWaitlist: MatchWaitlistEntry[];
  votes: MatchVote[];
  ratings: MatchRating[];
  ratingHistory: PlayerRatingHistory[];
  subscribers: Subscriber[];
  specialCards: SpecialCardRecord[];
}

interface FutStoreContextValue {
  hydrated: boolean;
  players: Player[];
  matches: Match[];
  matchPlayers: MatchPlayer[];
  matchWaitlist: MatchWaitlistEntry[];
  votes: MatchVote[];
  ratings: MatchRating[];
  ratingHistory: PlayerRatingHistory[];
  subscribers: Subscriber[];
  specialCards: SpecialCardRecord[];
  isAdmin: boolean;
  currentPlayer: Player | null;
  voterFingerprint: string;

  // Admin Auth
  loginAdmin: (username: string, password: string) => boolean;
  logoutAdmin: () => void;

  // Player Auth & Profile
  registerPlayer: (input: {
    email: string;
    password: string;
    name: string;
    nickname: string;
    position: Position;
    avatar_url?: string | null;
    notify_emails?: boolean;
  }) => Promise<{ ok: boolean; error?: string; player?: Player }>;
  loginPlayer: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string; player?: Player }>;
  logoutPlayer: () => void;
  updateOwnProfile: (input: {
    name: string;
    nickname: string;
    position: Position;
    avatar_url: string | null;
    notify_emails: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;

  // Players CRUD (Admin)
  upsertPlayer: (
    player: Omit<Player, "id" | "overall" | "created_at"> & { id?: string },
    options?: {
      generatePassword?: boolean;
      isPasswordReset?: boolean;
      cardPngDataUrl?: string | null;
    }
  ) => Promise<{
    ok: boolean;
    error?: string;
    player?: Player;
    emailSent?: boolean;
    emailWarning?: string;
  }>;
  deletePlayer: (playerId: string) => void;

  // Matches CRUD & workflow
  createMatch: (input: {
    match_date: string;
    location: string;
    status?: "scheduled" | "voting_open";
    team_a_name: string;
    team_b_name: string;
    team_a_color?: TeamColorId;
    team_b_color?: TeamColorId;
    max_players?: number;
    teamAPlayerIds?: string[];
    teamBPlayerIds?: string[];
  }) => Match;
  updateMatchDetails: (
    matchId: string,
    input: {
      match_date: string;
      location: string;
      team_a_name: string;
      team_b_name: string;
      team_a_color?: TeamColorId;
      team_b_color?: TeamColorId;
      max_players?: number;
    }
  ) => void;
  deleteMatch: (matchId: string) => void;
  joinOrSwitchTeam: (
    matchId: string,
    team?: "A" | "B"
  ) => Promise<{
    ok: boolean;
    action?: "joined" | "switched" | "waitlisted" | "already_joined";
    queuePosition?: number;
    error?: string;
  }>;
  leaveMatch: (matchId: string) => Promise<{
    ok: boolean;
    outcome?: "left_match" | "left_waitlist";
    error?: string;
  }>;
  adminAddPlayerToMatch: (
    matchId: string,
    playerId: string,
    team?: "A" | "B"
  ) => Promise<{
    ok: boolean;
    action?: "joined" | "switched" | "waitlisted" | "already_joined";
    queuePosition?: number;
    error?: string;
  }>;
  adminRemovePlayerFromMatch: (
    matchId: string,
    playerId: string
  ) => Promise<{ ok: boolean; promotedCount?: number; error?: string }>;
  adminReplaceMatchPlayer: (
    matchId: string,
    outPlayerId: string,
    inPlayerId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  reopenMatch: (matchId: string) => Promise<{ ok: boolean; error?: string }>;
  clearMatchVotes: (matchId: string) => Promise<{ ok: boolean; error?: string }>;
  autoBalanceMatchTeams: (matchId: string) => { ok: boolean; error?: string };
  swapMatchPlayerTeam: (matchId: string, playerId: string) => void;
  updateMatchScoreAndGoals: (
    matchId: string,
    scoreA: number,
    scoreB: number,
    playerGoals: Record<string, number>,
    playerAssists?: Record<string, number>,
    guestGoalsA?: number,
    guestGoalsB?: number
  ) => void;
  openMatchVoting: (matchId: string) => void;
  closeMatchVotingAndFinish: (
    matchId: string,
    options: {
      promoteMvpToTotw: boolean;
      overrideMvpId?: string | null;
      scoresAndGoals?: {
        scoreA: number;
        scoreB: number;
        playerGoals: Record<string, number>;
        playerAssists?: Record<string, number>;
        guestGoalsA?: number;
        guestGoalsB?: number;
      };
    }
  ) => Promise<{
    ok: boolean;
    error?: string;
    winnerId: string | null;
    changes: ProgressionChange[];
  }>;

  // Voting & Subscribers
  castMvpVote: (
    matchId: string,
    mvpPlayerId: string
  ) => { ok: boolean; error?: string };
  hasCurrentPlayerVotedInMatch: (matchId: string) => boolean;
  getMatchRatings: (matchId: string) => MatchRating[];
  getPlayerRatingHistory: (playerId: string) => PlayerRatingHistory[];
  addSubscriber: (email: string) => { ok: boolean; error?: string };

  // Derived helpers
  getPlayerById: (id: string | null | undefined) => Player | undefined;
  getMatchPlayers: (matchId: string) => (MatchPlayer & { player: Player })[];
  getMatchWaitlist: (
    matchId: string
  ) => (MatchWaitlistEntry & { player: Player; position: number })[];
  getMatchVotes: (matchId: string) => MatchVote[];
  getPlayerCareerStats: (playerId: string) => PlayerCareerStats;
  getPlayerBonusBreakdown: (playerId: string) => PerformanceBonusBreakdown;
}

const FutStoreContext = createContext<FutStoreContextValue | null>(null);

function generateId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function dbPost(
  action: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; error?: string; [key: string]: unknown }> {
  try {
    const res = await fetch("/api/db", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload }),
    });
    return await res.json();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error de conexión con servidor",
    };
  }
}

function calculateCareerStats(
  playerId: string,
  matches: Match[],
  matchPlayers: MatchPlayer[]
): PlayerCareerStats {
  const completedMatchIds = new Set(
    matches.filter((m) => isMatchPlayed(m)).map((m) => m.id)
  );

  const appearances = matchPlayers.filter(
    (mp) => mp.player_id === playerId && completedMatchIds.has(mp.match_id)
  );

  let goals = 0;
  let assists = 0;
  let wins = 0;

  for (const app of appearances) {
    goals += app.goals;
    assists += app.assists;
    const match = matches.find((m) => m.id === app.match_id);
    if (match) {
      const teamWon =
        (app.team === "A" && match.score_a > match.score_b) ||
        (app.team === "B" && match.score_b > match.score_a);
      if (teamWon) wins += 1;
    }
  }

  const mvpAwards = matches.filter(
    (m) => m.status === "finished" && m.mvp_player_id === playerId
  ).length;

  const matchesPlayed = appearances.length;
  const winRate =
    matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 100) : 0;

  return {
    matchesPlayed,
    goals,
    assists,
    mvpAwards,
    wins,
    winRate,
  };
}

const DEFAULT_STATE: PersistedState = {
  players: [],
  matches: [],
  matchPlayers: [],
  matchWaitlist: [],
  votes: [],
  ratings: [],
  ratingHistory: [],
  subscribers: [],
  specialCards: [],
};

export function FutStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [currentPlayerId, setCurrentPlayerId] = useState<string | null>(null);
  const [voterFingerprint, setVoterFingerprint] = useState("local-guest");

  const refreshFromServer = useCallback(async () => {
    try {
      const res = await fetch("/api/db", { cache: "no-store" });
      const json = await res.json();
      if (json?.ok && json.data) {
        setState({
          players: json.data.players ?? [],
          matches: json.data.matches ?? [],
          matchPlayers: json.data.matchPlayers ?? [],
          matchWaitlist: json.data.matchWaitlist ?? [],
          votes: json.data.votes ?? [],
          ratings: [],
          ratingHistory: json.data.ratingHistory ?? [],
          subscribers: json.data.subscribers ?? [],
          specialCards: json.data.specialCards ?? [],
        });
        return true;
      }
    } catch {
      // Fallback to local cache
    }
    return false;
  }, []);

  // Load persisted state from Supabase (with localStorage fallback)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        let fp = localStorage.getItem(FINGERPRINT_KEY);
        if (!fp) {
          fp = generateId();
          localStorage.setItem(FINGERPRINT_KEY, fp);
        }
        if (active) setVoterFingerprint(fp);

        if (localStorage.getItem(ADMIN_AUTH_KEY) === "true" && active) {
          setIsAdmin(true);
        }
        const savedPlayerId = localStorage.getItem(CURRENT_PLAYER_KEY);
        if (savedPlayerId && active) {
          setCurrentPlayerId(savedPlayerId);
        }

        const loadedRemote = await refreshFromServer();
        if (!loadedRemote && active) {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as Partial<PersistedState>;
            if (parsed) {
              setState({
                players: parsed.players ?? [],
                matches: parsed.matches ?? [],
                matchPlayers: parsed.matchPlayers ?? [],
                matchWaitlist: parsed.matchWaitlist ?? [],
                votes: parsed.votes ?? [],
                ratings: parsed.ratings ?? [],
                ratingHistory: parsed.ratingHistory ?? [],
                subscribers: parsed.subscribers ?? [],
                specialCards: parsed.specialCards ?? [],
              });
            }
          }
        }
      } catch {
        // ignore storage errors
      } finally {
        if (active) setHydrated(true);
      }
    })();

    const onFocus = () => {
      void refreshFromServer();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshFromServer]);

  // Persist state on change
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [state, hydrated]);

  // Derived players with live 5-match performance bonus and automatic FIFA/TOTY/ICON tier
  const enrichedPlayers = useMemo<Player[]>(() => {
    return state.players.map((p) => {
      const breakdown = computePlayerPerformanceBonus(
        p.id,
        state.matches,
        state.matchPlayers
      );
      const baseOverall = computeOverall(p, 0);
      const finalOverall = computeOverall(p, breakdown.totalBonus);
      const effectiveTier = resolveEffectiveCardTier({
        overall: finalOverall,
        storedTier: p.card_tier,
        totalMvps: breakdown.totalMvps,
        totalMatchesPlayed: breakdown.totalMatchesPlayed,
      });
      return {
        ...p,
        card_tier: effectiveTier,
        base_overall: baseOverall,
        performance_bonus: breakdown.totalBonus,
        overall: finalOverall,
      };
    });
  }, [state.players, state.matches, state.matchPlayers]);

  const currentPlayer = useMemo(
    () =>
      currentPlayerId
        ? enrichedPlayers.find((p) => p.id === currentPlayerId) ?? null
        : null,
    [enrichedPlayers, currentPlayerId]
  );

  const persistPlayerSession = useCallback((playerId: string | null) => {
    setCurrentPlayerId(playerId);
    try {
      if (playerId) {
        localStorage.setItem(CURRENT_PLAYER_KEY, playerId);
      } else {
        localStorage.removeItem(CURRENT_PLAYER_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const loginAdmin = useCallback((username: string, password: string) => {
    if (
      username.trim() === DEFAULT_ADMIN_USER &&
      password === DEFAULT_ADMIN_PASS
    ) {
      setIsAdmin(true);
      try {
        localStorage.setItem(ADMIN_AUTH_KEY, "true");
      } catch {
        // ignore
      }
      return true;
    }
    return false;
  }, []);

  const logoutAdmin = useCallback(() => {
    setIsAdmin(false);
    try {
      localStorage.removeItem(ADMIN_AUTH_KEY);
    } catch {
      // ignore
    }
  }, []);

  const registerPlayer = useCallback(
    async (input: {
      email: string;
      password: string;
      name: string;
      nickname: string;
      position: Position;
      avatar_url?: string | null;
      notify_emails?: boolean;
    }) => {
      const normalizedEmail = input.email.trim().toLowerCase();
      if (!isValidEmail(normalizedEmail)) {
        return { ok: false, error: "Introduce un correo electrónico válido." };
      }
      if (input.password.trim().length < 4) {
        return {
          ok: false,
          error: "La contraseña debe tener al menos 4 caracteres.",
        };
      }
      if (!input.name.trim() || !input.nickname.trim()) {
        return { ok: false, error: "Completa tu nombre y mote FUT." };
      }

      const duplicate = state.players.find(
        (p) => p.email?.toLowerCase() === normalizedEmail
      );
      if (duplicate) {
        return {
          ok: false,
          error:
            "Ya existe un jugador registrado con ese correo. Inicia sesión.",
        };
      }

      const acceptsEmails = input.notify_emails ?? true;

      // Every newly registered player starts at Silver (70 across all 6 stats)
      const newPlayer: Player = {
        id: generateId(),
        name: input.name.trim(),
        nickname: input.nickname.trim().toUpperCase(),
        email: normalizedEmail,
        password: input.password.trim(),
        role: "player",
        notify_emails: acceptsEmails,
        last_delta: 0,
        avatar_url: input.avatar_url ?? null,
        position: input.position,
        card_tier: "silver",
        playstyles: [],
        pace: 70,
        shooting: 70,
        passing: 70,
        dribbling: 70,
        defending: 70,
        physical: 70,
        overall: 70,
        created_at: new Date().toISOString(),
      };

      const serverRes = await dbPost("registerPlayer", { player: newPlayer });
      if (!serverRes.ok && serverRes.configured !== false) {
        return {
          ok: false,
          error:
            serverRes.error ??
            "No se pudo guardar tu registro en el servidor. Inténtalo de nuevo.",
        };
      }

      const finalPlayer: Player = {
        ...newPlayer,
        avatar_url:
          typeof serverRes.avatar_url === "string"
            ? serverRes.avatar_url
            : newPlayer.avatar_url,
      };

      setState((prev) => {
        const alreadySubscribed = prev.subscribers.some(
          (s) => s.email === normalizedEmail
        );
        const nextSubscribers =
          acceptsEmails && !alreadySubscribed
            ? [
                {
                  id: generateId(),
                  email: normalizedEmail,
                  player_id: finalPlayer.id,
                  is_active: true,
                  created_at: new Date().toISOString(),
                },
                ...prev.subscribers,
              ]
            : prev.subscribers;

        return {
          ...prev,
          players: [finalPlayer, ...prev.players],
          subscribers: nextSubscribers,
        };
      });

      persistPlayerSession(finalPlayer.id);
      return { ok: true, player: finalPlayer };
    },
    [state.players, persistPlayerSession]
  );

  const loginPlayer = useCallback(
    async (email: string, password: string) => {
      const normalized = email.trim().toLowerCase();
      const serverRes = await dbPost("loginPlayer", {
        email: normalized,
        password: password.trim(),
      });
      if (serverRes.ok && serverRes.player) {
        const logged = serverRes.player as Player;
        persistPlayerSession(logged.id);
        void refreshFromServer();
        return { ok: true, player: logged };
      }
      if (serverRes.configured !== false && serverRes.error) {
        return { ok: false, error: serverRes.error };
      }

      // Local fallback when Supabase isn't configured
      const found = state.players.find(
        (p) => p.email?.toLowerCase() === normalized
      );
      if (!found) {
        return {
          ok: false,
          error: "No existe ninguna cuenta con ese correo electrónico.",
        };
      }
      const expectedPassword = found.password ?? "";
      if (password.trim() !== expectedPassword) {
        return { ok: false, error: "Contraseña incorrecta." };
      }
      persistPlayerSession(found.id);
      return { ok: true, player: found };
    },
    [state.players, persistPlayerSession, refreshFromServer]
  );

  const logoutPlayer = useCallback(() => {
    persistPlayerSession(null);
  }, [persistPlayerSession]);

  const updateOwnProfile = useCallback(
    async (input: {
      name: string;
      nickname: string;
      position: Position;
      avatar_url: string | null;
      notify_emails: boolean;
    }) => {
      if (!currentPlayerId) {
        return { ok: false, error: "Debes iniciar sesión primero." };
      }
      if (!input.name.trim() || !input.nickname.trim()) {
        return { ok: false, error: "Nombre y mote son obligatorios." };
      }

      const trimmedName = input.name.trim();
      const trimmedNickname = input.nickname.trim().toUpperCase();

      const serverRes = await dbPost("updateOwnProfile", {
        playerId: currentPlayerId,
        name: trimmedName,
        nickname: trimmedNickname,
        position: input.position,
        avatar_url: input.avatar_url,
        notify_emails: input.notify_emails,
      });

      if (!serverRes.ok && serverRes.configured !== false) {
        return {
          ok: false,
          error:
            serverRes.error ??
            "No se pudieron guardar los cambios en el servidor.",
        };
      }

      const finalAvatarUrl =
        typeof serverRes.avatar_url === "string" || serverRes.avatar_url === null
          ? (serverRes.avatar_url as string | null)
          : input.avatar_url;

      setState((prev) => ({
        ...prev,
        players: prev.players.map((p) =>
          p.id === currentPlayerId
            ? {
                ...p,
                name: trimmedName,
                nickname: trimmedNickname,
                position: input.position,
                avatar_url: finalAvatarUrl,
                notify_emails: input.notify_emails,
              }
            : p
        ),
      }));

      return { ok: true };
    },
    [currentPlayerId]
  );

  const upsertPlayer = useCallback(
    async (
      input: Omit<Player, "id" | "overall" | "created_at"> & { id?: string },
      options?: {
        generatePassword?: boolean;
        isPasswordReset?: boolean;
        cardPngDataUrl?: string | null;
      }
    ): Promise<{
      ok: boolean;
      error?: string;
      player?: Player;
      emailSent?: boolean;
      emailWarning?: string;
    }> => {
      const bonus = input.performance_bonus ?? 0;
      const overall = computeOverall(input, bonus);
      const resolvedTier = isSpecialTier(input.card_tier)
        ? input.card_tier
        : standardTierFromOverall(overall);

      const existing = input.id
        ? state.players.find((p) => p.id === input.id)
        : undefined;

      const normalizedEmail =
        input.email !== undefined
          ? input.email?.trim().toLowerCase() || null
          : existing?.email ?? null;

      const candidate: Player = existing
        ? {
            ...existing,
            ...input,
            email: normalizedEmail,
            card_tier: resolvedTier,
            id: existing.id,
            overall,
          }
        : {
            role: "player",
            notify_emails: true,
            last_delta: 0,
            ...input,
            email: normalizedEmail,
            card_tier: resolvedTier,
            id: input.id ?? generateId(),
            overall,
            created_at: new Date().toISOString(),
          };

      const serverRes = await dbPost("upsertPlayer", {
        player: candidate,
        generatePassword: Boolean(options?.generatePassword),
        isPasswordReset: Boolean(options?.isPasswordReset),
        cardPngDataUrl: options?.cardPngDataUrl ?? null,
      });
      if (!serverRes.ok && serverRes.configured !== false) {
        return {
          ok: false,
          error:
            serverRes.error ??
            "No se pudo guardar el jugador en el servidor. Inténtalo de nuevo.",
        };
      }

      const finalAvatarUrl =
        typeof serverRes.avatar_url === "string" || serverRes.avatar_url === null
          ? (serverRes.avatar_url as string | null)
          : candidate.avatar_url;

      const saved: Player = {
        ...candidate,
        avatar_url: finalAvatarUrl,
      };

      const createdSpecialCard =
        serverRes.createdSpecialCard &&
        typeof serverRes.createdSpecialCard === "object"
          ? (serverRes.createdSpecialCard as SpecialCardRecord)
          : null;

      setState((prev) => {
        const existsNow = prev.players.some((p) => p.id === saved.id);
        return {
          ...prev,
          players: existsNow
            ? prev.players.map((p) => (p.id === saved.id ? saved : p))
            : [saved, ...prev.players],
          specialCards: createdSpecialCard
            ? [
                createdSpecialCard,
                ...prev.specialCards.filter(
                  (sc) => sc.id !== createdSpecialCard.id
                ),
              ]
            : prev.specialCards,
        };
      });

      return {
        ok: true,
        player: saved,
        emailSent: Boolean(serverRes.emailSent),
        emailWarning:
          typeof serverRes.emailWarning === "string"
            ? serverRes.emailWarning
            : undefined,
      };
    },
    [state.players]
  );

  const deletePlayer = useCallback(
    (playerId: string) => {
      if (currentPlayerId === playerId) {
        persistPlayerSession(null);
      }
      setState((prev) => ({
        ...prev,
        players: prev.players.filter((p) => p.id !== playerId),
        matchPlayers: prev.matchPlayers.filter((mp) => mp.player_id !== playerId),
        matchWaitlist: prev.matchWaitlist.filter((wl) => wl.player_id !== playerId),
        votes: prev.votes.filter((v) => v.mvp_vote_player_id !== playerId),
        ratings: prev.ratings.filter(
          (r) =>
            r.rater_player_id !== playerId && r.target_player_id !== playerId
        ),
        ratingHistory: prev.ratingHistory.filter(
          (h) => h.player_id !== playerId
        ),
        specialCards: prev.specialCards.filter(
          (sc) => sc.player_id !== playerId
        ),
      }));
      void dbPost("deletePlayer", { playerId });
    },
    [currentPlayerId, persistPlayerSession]
  );

  const createMatch = useCallback(
    (input: {
      match_date: string;
      location: string;
      status?: "scheduled" | "voting_open";
      team_a_name: string;
      team_b_name: string;
      team_a_color?: TeamColorId;
      team_b_color?: TeamColorId;
      max_players?: number;
      teamAPlayerIds?: string[];
      teamBPlayerIds?: string[];
    }): Match => {
      const newMatch: Match = {
        id: generateId(),
        match_date: input.match_date,
        location: input.location,
        status: input.status ?? "scheduled",
        max_players: input.max_players ?? 14,
        team_a_name: input.team_a_name || "Equipo Claro",
        team_b_name: input.team_b_name || "Equipo Oscuro",
        team_a_color: input.team_a_color ?? "white",
        team_b_color: input.team_b_color ?? "black",
        score_a: 0,
        score_b: 0,
        mvp_player_id: null,
        created_at: new Date().toISOString(),
      };

      const newMatchPlayers: MatchPlayer[] = [
        ...(input.teamAPlayerIds ?? []).map((pid) => ({
          id: generateId(),
          match_id: newMatch.id,
          player_id: pid,
          team: "A" as const,
          goals: 0,
          assists: 0,
        })),
        ...(input.teamBPlayerIds ?? []).map((pid) => ({
          id: generateId(),
          match_id: newMatch.id,
          player_id: pid,
          team: "B" as const,
          goals: 0,
          assists: 0,
        })),
      ];

      setState((prev) => ({
        ...prev,
        matches: [newMatch, ...prev.matches],
        matchPlayers: [...prev.matchPlayers, ...newMatchPlayers],
      }));

      void dbPost("createMatch", {
        match: newMatch,
        matchPlayers: newMatchPlayers,
      });

      return newMatch;
    },
    []
  );

  const updateMatchDetails = useCallback(
    (
      matchId: string,
      input: {
        match_date: string;
        location: string;
        team_a_name: string;
        team_b_name: string;
        team_a_color?: TeamColorId;
        team_b_color?: TeamColorId;
        max_players?: number;
      }
    ) => {
      setState((prev) => ({
        ...prev,
        matches: prev.matches.map((m) =>
          m.id === matchId
            ? {
                ...m,
                match_date: input.match_date,
                location: input.location,
                team_a_name: input.team_a_name || m.team_a_name,
                team_b_name: input.team_b_name || m.team_b_name,
                team_a_color: input.team_a_color ?? m.team_a_color,
                team_b_color: input.team_b_color ?? m.team_b_color,
                max_players: input.max_players ?? m.max_players,
              }
            : m
        ),
      }));
      void dbPost("updateMatchDetails", { matchId, ...input }).then(() => {
        void refreshFromServer();
      });
    },
    [refreshFromServer]
  );

  const deleteMatch = useCallback((matchId: string) => {
    setState((prev) => ({
      ...prev,
      matches: prev.matches.filter((m) => m.id !== matchId),
      matchPlayers: prev.matchPlayers.filter((mp) => mp.match_id !== matchId),
      matchWaitlist: prev.matchWaitlist.filter((wl) => wl.match_id !== matchId),
      votes: prev.votes.filter((v) => v.match_id !== matchId),
      ratings: prev.ratings.filter((r) => r.match_id !== matchId),
      ratingHistory: prev.ratingHistory.filter((h) => h.match_id !== matchId),
    }));
    void dbPost("deleteMatch", { matchId });
  }, []);

  const joinOrSwitchTeam = useCallback(
    async (matchId: string, team?: "A" | "B") => {
      if (!currentPlayerId) {
        return {
          ok: false,
          error: "Inicia sesión o regístrate para apuntarte.",
        };
      }
      const match = state.matches.find((m) => m.id === matchId);
      if (!match || match.status !== "scheduled") {
        return { ok: false, error: "Este partido ya no acepta inscripciones." };
      }
      if (Date.now() >= new Date(match.match_date).getTime()) {
        return {
          ok: false,
          error: "La convocatoria se cerró al alcanzar la hora del partido.",
        };
      }

      const serverRes = await dbPost("joinMatchAtomic", {
        matchId,
        playerId: currentPlayerId,
        team: team ?? null,
        isAdmin: false,
      });

      // Local-only fallback when Supabase is not configured
      if (serverRes.configured === false) {
        const roster = state.matchPlayers.filter((mp) => mp.match_id === matchId);
        const existing = roster.find((mp) => mp.player_id === currentPlayerId);
        if (existing) {
          const nextTeam = team ?? existing.team;
          setState((prev) => ({
            ...prev,
            matchPlayers: prev.matchPlayers.map((mp) =>
              mp.id === existing.id ? { ...mp, team: nextTeam } : mp
            ),
          }));
          return { ok: true, action: "switched" as const };
        }
        const maxPlayers = match.max_players ?? 14;
        if (roster.length < maxPlayers) {
          const entry: MatchPlayer = {
            id: generateId(),
            match_id: matchId,
            player_id: currentPlayerId,
            team: team ?? "A",
            goals: 0,
            assists: 0,
            joined_at: new Date().toISOString(),
          };
          setState((prev) => ({
            ...prev,
            matchWaitlist: prev.matchWaitlist.filter(
              (w) => !(w.match_id === matchId && w.player_id === currentPlayerId)
            ),
            matchPlayers: [...prev.matchPlayers, entry],
          }));
          return { ok: true, action: "joined" as const };
        }
        const existingWl = state.matchWaitlist.find(
          (w) => w.match_id === matchId && w.player_id === currentPlayerId
        );
        if (existingWl) {
          const pos =
            state.matchWaitlist
              .filter((w) => w.match_id === matchId)
              .findIndex((w) => w.id === existingWl.id) + 1;
          return {
            ok: true,
            action: "waitlisted" as const,
            queuePosition: Math.max(1, pos),
          };
        }
        const wlEntry: MatchWaitlistEntry = {
          id: generateId(),
          match_id: matchId,
          player_id: currentPlayerId,
          joined_at: new Date().toISOString(),
          seq: Date.now(),
        };
        const nextPos =
          state.matchWaitlist.filter((w) => w.match_id === matchId).length + 1;
        setState((prev) => ({
          ...prev,
          matchWaitlist: [...prev.matchWaitlist, wlEntry],
        }));
        return {
          ok: true,
          action: "waitlisted" as const,
          queuePosition: nextPos,
        };
      }

      if (!serverRes.ok) {
        void refreshFromServer();
        return {
          ok: false,
          error: serverRes.error ?? "No se pudo completar la inscripción.",
        };
      }

      const outcome = String(serverRes.outcome || "joined") as
        | "joined"
        | "switched"
        | "waitlisted"
        | "already_joined";

      if (outcome === "waitlisted") {
        const wl = serverRes.waitlist_entry as MatchWaitlistEntry | undefined;
        const pos = Number(serverRes.queue_position ?? 1);
        if (wl) {
          setState((prev) => ({
            ...prev,
            matchWaitlist: prev.matchWaitlist.some((w) => w.id === wl.id)
              ? prev.matchWaitlist
              : [...prev.matchWaitlist, wl],
          }));
        }
        void refreshFromServer();
        return { ok: true, action: "waitlisted" as const, queuePosition: pos };
      }

      const mp = serverRes.match_player as MatchPlayer | undefined;
      if (mp) {
        setState((prev) => {
          const exists = prev.matchPlayers.some(
            (x) => x.match_id === matchId && x.player_id === currentPlayerId
          );
          return {
            ...prev,
            matchWaitlist: prev.matchWaitlist.filter(
              (w) => !(w.match_id === matchId && w.player_id === currentPlayerId)
            ),
            matchPlayers: exists
              ? prev.matchPlayers.map((x) =>
                  x.match_id === matchId && x.player_id === currentPlayerId
                    ? mp
                    : x
                )
              : [...prev.matchPlayers, mp],
          };
        });
      }
      void refreshFromServer();
      return { ok: true, action: outcome };
    },
    [
      currentPlayerId,
      state.matches,
      state.matchPlayers,
      state.matchWaitlist,
      refreshFromServer,
    ]
  );

  const leaveMatch = useCallback(
    async (matchId: string) => {
      if (!currentPlayerId) {
        return { ok: false, error: "Debes iniciar sesión primero." };
      }
      const match = state.matches.find((m) => m.id === matchId);
      if (!match || match.status !== "scheduled") {
        return { ok: false, error: "Este partido ya no permite cambios." };
      }
      if (Date.now() >= new Date(match.match_date).getTime()) {
        return {
          ok: false,
          error: "La convocatoria se cerró al alcanzar la hora del partido.",
        };
      }

      const serverRes = await dbPost("leaveMatchAtomic", {
        matchId,
        playerId: currentPlayerId,
        isAdmin: false,
      });

      if (serverRes.configured === false) {
        const wasInWl = state.matchWaitlist.some(
          (w) => w.match_id === matchId && w.player_id === currentPlayerId
        );
        if (wasInWl) {
          setState((prev) => ({
            ...prev,
            matchWaitlist: prev.matchWaitlist.filter(
              (w) => !(w.match_id === matchId && w.player_id === currentPlayerId)
            ),
          }));
          return { ok: true, outcome: "left_waitlist" as const };
        }
        setState((prev) => {
          const removed = prev.matchPlayers.find(
            (mp) => mp.match_id === matchId && mp.player_id === currentPlayerId
          );
          const remainingMp = prev.matchPlayers.filter(
            (mp) => !(mp.match_id === matchId && mp.player_id === currentPlayerId)
          );
          const nextInLine = prev.matchWaitlist
            .filter((w) => w.match_id === matchId)
            .sort(
              (a, b) =>
                new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime()
            )[0];
          if (removed && nextInLine) {
            const promotedMp: MatchPlayer = {
              id: generateId(),
              match_id: matchId,
              player_id: nextInLine.player_id,
              team: removed.team,
              goals: 0,
              assists: 0,
              joined_at: new Date().toISOString(),
            };
            return {
              ...prev,
              matchPlayers: [...remainingMp, promotedMp],
              matchWaitlist: prev.matchWaitlist.filter(
                (w) => w.id !== nextInLine.id
              ),
            };
          }
          return { ...prev, matchPlayers: remainingMp };
        });
        return { ok: true, outcome: "left_match" as const };
      }

      if (!serverRes.ok) {
        void refreshFromServer();
        return {
          ok: false,
          error: serverRes.error ?? "No se pudo tramitar la baja.",
        };
      }

      await refreshFromServer();
      const outcome =
        serverRes.outcome === "left_waitlist"
          ? ("left_waitlist" as const)
          : ("left_match" as const);
      return { ok: true, outcome };
    },
    [
      currentPlayerId,
      state.matches,
      state.matchWaitlist,
      refreshFromServer,
    ]
  );

  const adminAddPlayerToMatch = useCallback(
    async (matchId: string, playerId: string, team?: "A" | "B") => {
      const serverRes = await dbPost("joinMatchAtomic", {
        matchId,
        playerId,
        team: team ?? null,
        isAdmin: true,
      });

      if (serverRes.configured === false) {
        const roster = state.matchPlayers.filter((mp) => mp.match_id === matchId);
        if (roster.some((mp) => mp.player_id === playerId)) {
          return { ok: false, error: "Ese jugador ya está en este partido." };
        }
        const match = state.matches.find((m) => m.id === matchId);
        const maxPlayers = match?.max_players ?? 14;
        if (roster.length >= maxPlayers) {
          const wlEntry: MatchWaitlistEntry = {
            id: generateId(),
            match_id: matchId,
            player_id: playerId,
            joined_at: new Date().toISOString(),
            seq: Date.now(),
          };
          const pos =
            state.matchWaitlist.filter((w) => w.match_id === matchId).length + 1;
          setState((prev) => ({
            ...prev,
            matchWaitlist: [...prev.matchWaitlist, wlEntry],
          }));
          return { ok: true, action: "waitlisted" as const, queuePosition: pos };
        }
        const entry: MatchPlayer = {
          id: generateId(),
          match_id: matchId,
          player_id: playerId,
          team: team ?? "A",
          goals: 0,
          assists: 0,
          joined_at: new Date().toISOString(),
        };
        setState((prev) => ({
          ...prev,
          matchPlayers: [...prev.matchPlayers, entry],
        }));
        return { ok: true, action: "joined" as const };
      }

      if (!serverRes.ok) {
        return {
          ok: false,
          error: serverRes.error ?? "No se pudo añadir el jugador.",
        };
      }

      await refreshFromServer();
      const outcome = String(serverRes.outcome || "joined") as
        | "joined"
        | "switched"
        | "waitlisted"
        | "already_joined";
      return {
        ok: true,
        action: outcome,
        queuePosition:
          outcome === "waitlisted"
            ? Number(serverRes.queue_position ?? 1)
            : undefined,
      };
    },
    [state.matchPlayers, state.matches, state.matchWaitlist, refreshFromServer]
  );

  const adminRemovePlayerFromMatch = useCallback(
    async (matchId: string, playerId: string) => {
      const serverRes = await dbPost("leaveMatchAtomic", {
        matchId,
        playerId,
        isAdmin: true,
      });

      if (serverRes.configured === false) {
        setState((prev) => ({
          ...prev,
          matchPlayers: prev.matchPlayers.filter(
            (mp) => !(mp.match_id === matchId && mp.player_id === playerId)
          ),
          matchWaitlist: prev.matchWaitlist.filter(
            (wl) => !(wl.match_id === matchId && wl.player_id === playerId)
          ),
        }));
        return { ok: true, promotedCount: 0 };
      }

      if (!serverRes.ok) {
        return {
          ok: false,
          error: serverRes.error ?? "No se pudo quitar al jugador.",
        };
      }

      await refreshFromServer();
      const promotedCount = Array.isArray(serverRes.promoted)
        ? serverRes.promoted.length
        : 0;
      return { ok: true, promotedCount };
    },
    [refreshFromServer]
  );

  const adminReplaceMatchPlayer = useCallback(
    async (matchId: string, outPlayerId: string, inPlayerId: string) => {
      if (outPlayerId === inPlayerId) {
        return { ok: false, error: "Selecciona un jugador distinto." };
      }
      const serverRes = await dbPost("replaceMatchPlayer", {
        matchId,
        outPlayerId,
        inPlayerId,
      });

      if (serverRes.configured === false) {
        setState((prev) => {
          const outMp = prev.matchPlayers.find(
            (mp) => mp.match_id === matchId && mp.player_id === outPlayerId
          );
          if (!outMp) return prev;
          const nextMps = prev.matchPlayers.map((mp) =>
            mp.id === outMp.id
              ? {
                  ...mp,
                  player_id: inPlayerId,
                  goals: 0,
                  assists: 0,
                  joined_at: new Date().toISOString(),
                }
              : mp
          );
          return {
            ...prev,
            matchPlayers: nextMps,
            matchWaitlist: prev.matchWaitlist.filter(
              (w) => !(w.match_id === matchId && w.player_id === inPlayerId)
            ),
          };
        });
        return { ok: true };
      }

      if (!serverRes.ok) {
        return {
          ok: false,
          error:
            serverRes.error ??
            "No se pudo sustituir al jugador. Revisa el cupo o la conexión.",
        };
      }

      await refreshFromServer();
      return { ok: true };
    },
    [refreshFromServer]
  );

  const reopenMatch = useCallback(
    async (matchId: string) => {
      const serverRes = await dbPost("reopenMatch", { matchId });
      if (!serverRes.ok && serverRes.configured !== false) {
        return {
          ok: false,
          error: serverRes.error ?? "No se pudo reabrir el partido.",
        };
      }
      setState((prev) => ({
        ...prev,
        matches: prev.matches.map((m) =>
          m.id === matchId ? { ...m, status: "voting_open" } : m
        ),
      }));
      return { ok: true };
    },
    []
  );

  const clearMatchVotes = useCallback(async (matchId: string) => {
    const serverRes = await dbPost("clearMatchVotes", { matchId });
    if (!serverRes.ok && serverRes.configured !== false) {
      return {
        ok: false,
        error: serverRes.error ?? "No se pudieron reiniciar los votos.",
      };
    }
    setState((prev) => ({
      ...prev,
      votes: prev.votes.filter((v) => v.match_id !== matchId),
      matches: prev.matches.map((m) =>
        m.id === matchId ? { ...m, mvp_player_id: null } : m
      ),
    }));
    return { ok: true };
  }, []);

  const autoBalanceMatchTeams = useCallback(
    (matchId: string) => {
      const rosterEntries = state.matchPlayers.filter(
        (mp) => mp.match_id === matchId
      );
      if (rosterEntries.length < 2) {
        return {
          ok: false,
          error: "Se necesitan al menos 2 jugadores apuntados para balancear.",
        };
      }
      const rosterPlayers = rosterEntries
        .map((mp) => enrichedPlayers.find((p) => p.id === mp.player_id))
        .filter((p): p is Player => Boolean(p));

      const balanced = balanceTeams(rosterPlayers);
      const teamASet = new Set(balanced.teamA.map((p) => p.id));

      setState((prev) => ({
        ...prev,
        matchPlayers: prev.matchPlayers.map((mp) =>
          mp.match_id === matchId
            ? { ...mp, team: teamASet.has(mp.player_id) ? "A" : "B" }
            : mp
        ),
      }));
      void dbPost("updateMatchTeams", {
        updates: rosterEntries.map((mp) => ({
          match_id: matchId,
          player_id: mp.player_id,
          team: teamASet.has(mp.player_id) ? "A" : "B",
        })),
      });
      return { ok: true };
    },
    [state.matchPlayers, enrichedPlayers]
  );

  const swapMatchPlayerTeam = useCallback(
    (matchId: string, playerId: string) => {
      const target = state.matchPlayers.find(
        (mp) => mp.match_id === matchId && mp.player_id === playerId
      );
      const nextTeam: "A" | "B" = target?.team === "A" ? "B" : "A";
      setState((prev) => {
        const nextMatchPlayers = prev.matchPlayers.map((mp) =>
          mp.match_id === matchId && mp.player_id === playerId
            ? { ...mp, team: nextTeam }
            : mp
        );
        const matchMps = nextMatchPlayers.filter((mp) => mp.match_id === matchId);
        const totalGoals = matchMps.reduce((acc, r) => acc + r.goals, 0);
        const nextMatches = prev.matches.map((m) => {
          if (m.id !== matchId) return m;
          const guestA = Math.max(0, m.guest_goals_a ?? 0);
          const guestB = Math.max(0, m.guest_goals_b ?? 0);
          if (totalGoals <= 0 && guestA <= 0 && guestB <= 0) return m;
          return {
            ...m,
            score_a:
              matchMps
                .filter((r) => r.team === "A")
                .reduce((acc, r) => acc + r.goals, 0) + guestA,
            score_b:
              matchMps
                .filter((r) => r.team === "B")
                .reduce((acc, r) => acc + r.goals, 0) + guestB,
          };
        });
        return {
          ...prev,
          matches: nextMatches,
          matchPlayers: nextMatchPlayers,
        };
      });
      void dbPost("updateMatchTeams", {
        updates: [{ match_id: matchId, player_id: playerId, team: nextTeam }],
      });
    },
    [state.matchPlayers]
  );

  const updateMatchScoreAndGoals = useCallback(
    (
      matchId: string,
      scoreA: number,
      scoreB: number,
      playerGoals: Record<string, number>,
      playerAssists?: Record<string, number>,
      guestGoalsA?: number,
      guestGoalsB?: number
    ) => {
      let shouldMarkPlayed = false;
      setState((prev) => ({
        ...prev,
        matches: prev.matches.map((m) => {
          if (m.id !== matchId) return m;
          const playedNow =
            m.status === "scheduled" &&
            Date.now() >= new Date(m.match_date).getTime();
          if (playedNow) shouldMarkPlayed = true;
          return {
            ...m,
            score_a: scoreA,
            score_b: scoreB,
            guest_goals_a:
              typeof guestGoalsA === "number"
                ? Math.max(0, Math.floor(guestGoalsA))
                : (m.guest_goals_a ?? 0),
            guest_goals_b:
              typeof guestGoalsB === "number"
                ? Math.max(0, Math.floor(guestGoalsB))
                : (m.guest_goals_b ?? 0),
            status: playedNow ? "voting_open" : m.status,
          };
        }),
        matchPlayers: prev.matchPlayers.map((mp) => {
          if (mp.match_id !== matchId) return mp;
          const nextGoals =
            mp.player_id in playerGoals
              ? Math.max(0, playerGoals[mp.player_id])
              : mp.goals;
          const nextAssists =
            playerAssists && mp.player_id in playerAssists
              ? Math.max(0, playerAssists[mp.player_id])
              : mp.assists;
          return { ...mp, goals: nextGoals, assists: nextAssists };
        }),
      }));
      const targetMatch = state.matches.find((m) => m.id === matchId);
      const markPlayed =
        shouldMarkPlayed ||
        Boolean(
          targetMatch &&
            targetMatch.status === "scheduled" &&
            Date.now() >= new Date(targetMatch.match_date).getTime()
        );
      void dbPost("updateMatchScoreAndGoals", {
        matchId,
        scoreA,
        scoreB,
        guestGoalsA:
          typeof guestGoalsA === "number"
            ? Math.max(0, Math.floor(guestGoalsA))
            : undefined,
        guestGoalsB:
          typeof guestGoalsB === "number"
            ? Math.max(0, Math.floor(guestGoalsB))
            : undefined,
        playerGoals,
        playerAssists: playerAssists ?? {},
        markPlayed,
      });
    },
    [state.matches]
  );

  const openMatchVoting = useCallback((matchId: string) => {
    setState((prev) => ({
      ...prev,
      matches: prev.matches.map((m) =>
        m.id === matchId ? { ...m, status: "voting_open" } : m
      ),
    }));
  }, []);

  const closeMatchVotingAndFinish = useCallback(
    async (
      matchId: string,
      options: {
        promoteMvpToTotw: boolean;
        overrideMvpId?: string | null;
        scoresAndGoals?: {
          scoreA: number;
          scoreB: number;
          playerGoals: Record<string, number>;
          playerAssists?: Record<string, number>;
          guestGoalsA?: number;
          guestGoalsB?: number;
        };
      }
    ) => {
      // Compute deterministically from current state + latest unsaved scores/goals
      let winnerId: string | null = options.overrideMvpId ?? null;
      if (!winnerId) {
        const matchVotes = state.votes.filter((v) => v.match_id === matchId);
        const counts = new Map<string, number>();
        for (const v of matchVotes) {
          counts.set(
            v.mvp_vote_player_id,
            (counts.get(v.mvp_vote_player_id) ?? 0) + 1
          );
        }
        let maxVotes = 0;
        counts.forEach((count, pid) => {
          if (count > maxVotes) {
            maxVotes = count;
            winnerId = pid;
          }
        });
      }

      const sg = options.scoresAndGoals;
      const latestMatchPlayers = sg
        ? state.matchPlayers.map((mp) => {
            if (mp.match_id !== matchId) return mp;
            const nextGoals =
              mp.player_id in sg.playerGoals
                ? Math.max(0, sg.playerGoals[mp.player_id])
                : mp.goals;
            const nextAssists =
              sg.playerAssists && mp.player_id in sg.playerAssists
                ? Math.max(0, sg.playerAssists[mp.player_id])
                : mp.assists;
            return { ...mp, goals: nextGoals, assists: nextAssists };
          })
        : state.matchPlayers;

      const roster = latestMatchPlayers.filter((mp) => mp.match_id === matchId);

      // Simulate matches after closing this match so new MVP + win + goals + assists count
      const simulatedMatches = state.matches.map((m) =>
        m.id === matchId
          ? {
              ...m,
              status: "finished" as const,
              mvp_player_id: winnerId,
              score_a: sg ? sg.scoreA : m.score_a,
              score_b: sg ? sg.scoreB : m.score_b,
            }
          : m
      );

      const bonusByPlayerId: Record<string, number> = {};
      const milestonesByPlayerId: Record<
        string,
        { totalMvps: number; totalMatchesPlayed: number }
      > = {};
      for (const p of enrichedPlayers) {
        const bd = computePlayerPerformanceBonus(
          p.id,
          simulatedMatches,
          latestMatchPlayers
        );
        bonusByPlayerId[p.id] = bd.totalBonus;
        milestonesByPlayerId[p.id] = {
          totalMvps: bd.totalMvps,
          totalMatchesPlayed: bd.totalMatchesPlayed,
        };
      }

      const { updatedPlayers, historyEntries, changes } = applyMatchProgression({
        matchId,
        players: enrichedPlayers,
        roster,
        votes: state.votes,
        mvpPlayerId: winnerId,
        promoteMvpToTotw: options.promoteMvpToTotw,
        bonusByPlayerId,
        milestonesByPlayerId,
      });

      if (sg) {
        const scoreRes = await dbPost("updateMatchScoreAndGoals", {
          matchId,
          scoreA: sg.scoreA,
          scoreB: sg.scoreB,
          guestGoalsA:
            typeof sg.guestGoalsA === "number"
              ? Math.max(0, Math.floor(sg.guestGoalsA))
              : undefined,
          guestGoalsB:
            typeof sg.guestGoalsB === "number"
              ? Math.max(0, Math.floor(sg.guestGoalsB))
              : undefined,
          playerGoals: sg.playerGoals,
          playerAssists: sg.playerAssists ?? {},
        });
        if (!scoreRes.ok && scoreRes.configured !== false) {
          return {
            ok: false,
            error:
              scoreRes.error ??
              "No se pudieron guardar los goles antes de cerrar el partido.",
            winnerId: null,
            changes: [],
          };
        }
      }

      // Build immutable special_cards snapshots for this match closure (MVP IF + any newly unlocked TOTS/ICON)
      const targetMatch = state.matches.find((m) => m.id === matchId);
      const finishedBefore = state.matches.filter(
        (m) => m.status === "finished" && m.id !== matchId
      ).length;
      const jornadaNum = finishedBefore + 1;
      const finalScoreA = sg ? sg.scoreA : (targetMatch?.score_a ?? 0);
      const finalScoreB = sg ? sg.scoreB : (targetMatch?.score_b ?? 0);
      const matchSummaryLabel = targetMatch
        ? `${targetMatch.location} (${targetMatch.team_a_name} ${finalScoreA}-${finalScoreB} ${targetMatch.team_b_name})`
        : "Partido del club";
      const awardedAt = targetMatch?.match_date ?? new Date().toISOString();

      const newSpecialCards: SpecialCardRecord[] = [];
      const updatedById = new Map(updatedPlayers.map((p) => [p.id, p]));
      const prevById = new Map(enrichedPlayers.map((p) => [p.id, p]));

      if (winnerId && options.promoteMvpToTotw) {
        const winnerPlayer = updatedById.get(winnerId);
        if (winnerPlayer) {
          newSpecialCards.push({
            id: generateId(),
            player_id: winnerPlayer.id,
            match_id: matchId,
            card_tier: "totw",
            edition_label: `IF · Jornada ${jornadaNum}`,
            overall_snapshot: winnerPlayer.overall,
            name_snapshot: winnerPlayer.name,
            nickname_snapshot: winnerPlayer.nickname,
            position_snapshot: winnerPlayer.position,
            avatar_url_snapshot: winnerPlayer.avatar_url,
            pace: winnerPlayer.pace,
            shooting: winnerPlayer.shooting,
            passing: winnerPlayer.passing,
            dribbling: winnerPlayer.dribbling,
            defending: winnerPlayer.defending,
            physical: winnerPlayer.physical,
            playstyles: winnerPlayer.playstyles ?? [],
            reason: `MVP · ${matchSummaryLabel}`,
            awarded_at: awardedAt,
          });
        }
      }

      for (const up of updatedPlayers) {
        const prevP = prevById.get(up.id);
        if (
          (up.card_tier === "tots" || up.card_tier === "icon") &&
          prevP &&
          prevP.card_tier !== up.card_tier
        ) {
          newSpecialCards.push({
            id: generateId(),
            player_id: up.id,
            match_id: matchId,
            card_tier: up.card_tier,
            edition_label:
              up.card_tier === "icon" ? "Leyenda · ICON" : "TOTY / TOTS",
            overall_snapshot: up.overall,
            name_snapshot: up.name,
            nickname_snapshot: up.nickname,
            position_snapshot: up.position,
            avatar_url_snapshot: up.avatar_url,
            pace: up.pace,
            shooting: up.shooting,
            passing: up.passing,
            dribbling: up.dribbling,
            defending: up.defending,
            physical: up.physical,
            playstyles: up.playstyles ?? [],
            reason:
              up.card_tier === "icon"
                ? `Hito Leyenda desbloqueado · ${matchSummaryLabel}`
                : `Hito TOTY/TOTS desbloqueado · ${matchSummaryLabel}`,
            awarded_at: awardedAt,
          });
        }
      }

      const closeRes = await dbPost("closeMatch", {
        matchId,
        winnerId,
        updatedPlayers,
        historyEntries,
        specialCards: newSpecialCards,
      });
      if (!closeRes.ok && closeRes.configured !== false) {
        return {
          ok: false,
          error:
            closeRes.error ??
            "No se pudo cerrar el partido en el servidor. Inténtalo de nuevo.",
          winnerId: null,
          changes: [],
        };
      }

      const persistedSpecialCards: SpecialCardRecord[] =
        Array.isArray(closeRes.specialCards) && closeRes.specialCards.length > 0
          ? (closeRes.specialCards as SpecialCardRecord[])
          : newSpecialCards;

      setState((prev) => {
        const existingIds = new Set(persistedSpecialCards.map((sc) => sc.id));
        return {
          ...prev,
          players: updatedPlayers,
          matchPlayers: latestMatchPlayers,
          ratingHistory: [...historyEntries, ...prev.ratingHistory],
          specialCards: [
            ...persistedSpecialCards,
            ...prev.specialCards.filter((sc) => !existingIds.has(sc.id)),
          ],
          matches: prev.matches.map((m) =>
            m.id === matchId
              ? {
                  ...m,
                  status: "finished",
                  mvp_player_id: winnerId,
                  score_a: sg ? sg.scoreA : m.score_a,
                  score_b: sg ? sg.scoreB : m.score_b,
                  guest_goals_a:
                    sg && typeof sg.guestGoalsA === "number"
                      ? Math.max(0, Math.floor(sg.guestGoalsA))
                      : (m.guest_goals_a ?? 0),
                  guest_goals_b:
                    sg && typeof sg.guestGoalsB === "number"
                      ? Math.max(0, Math.floor(sg.guestGoalsB))
                      : (m.guest_goals_b ?? 0),
                }
              : m
          ),
        };
      });

      return { ok: true, winnerId, changes };
    },
    [state.votes, state.matchPlayers, state.matches, enrichedPlayers]
  );

  const hasCurrentPlayerVotedInMatch = useCallback(
    (matchId: string) => {
      if (!currentPlayerId) return false;
      return state.votes.some(
        (v) =>
          v.match_id === matchId &&
          (v.voter_player_id === currentPlayerId ||
            v.voter_fingerprint === `player-${currentPlayerId}`)
      );
    },
    [state.votes, currentPlayerId]
  );

  const castMvpVote = useCallback(
    (matchId: string, mvpPlayerId: string) => {
      if (!currentPlayerId) {
        return {
          ok: false,
          error: "Debes iniciar sesión con tu cuenta de jugador para votar.",
        };
      }

      const match = state.matches.find((m) => m.id === matchId);
      if (!match || getEffectiveMatchPhase(match) !== "voting_open") {
        return {
          ok: false,
          error: "La votación para este partido no está abierta actualmente.",
        };
      }

      const roster = state.matchPlayers.filter((mp) => mp.match_id === matchId);
      const isInMatch = roster.some((mp) => mp.player_id === currentPlayerId);
      if (!isInMatch) {
        return {
          ok: false,
          error: "Solo los jugadores convocados a este partido pueden votar.",
        };
      }

      if (hasCurrentPlayerVotedInMatch(matchId)) {
        return {
          ok: false,
          error: "Ya has emitido tu voto MVP en este partido.",
        };
      }

      if (mvpPlayerId === currentPlayerId) {
        return { ok: false, error: "No puedes votarte a ti mismo como MVP." };
      }

      const newVote: MatchVote = {
        id: generateId(),
        match_id: matchId,
        voter_fingerprint: `player-${currentPlayerId}`,
        voter_player_id: currentPlayerId,
        mvp_vote_player_id: mvpPlayerId,
        created_at: new Date().toISOString(),
      };

      setState((prev) => ({
        ...prev,
        votes: [...prev.votes, newVote],
      }));

      void dbPost("castMvpVote", { vote: newVote });
      return { ok: true };
    },
    [currentPlayerId, state.matches, state.matchPlayers, hasCurrentPlayerVotedInMatch]
  );

  const getMatchRatings = useCallback(
    (matchId: string) => state.ratings.filter((r) => r.match_id === matchId),
    [state.ratings]
  );

  const getPlayerRatingHistory = useCallback(
    (playerId: string) =>
      state.ratingHistory
        .filter((h) => h.player_id === playerId)
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        ),
    [state.ratingHistory]
  );

  const addSubscriber = useCallback(
    (email: string) => {
      const normalized = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
        return { ok: false, error: "Introduce un correo electrónico válido." };
      }
      if (state.subscribers.some((s) => s.email === normalized)) {
        return { ok: false, error: "Este correo ya está suscrito a los avisos." };
      }
      const sub: Subscriber = {
        id: generateId(),
        email: normalized,
        player_id: null,
        is_active: true,
        created_at: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        subscribers: [sub, ...prev.subscribers],
      }));
      return { ok: true };
    },
    [state.subscribers]
  );

  const getPlayerById = useCallback(
    (id: string | null | undefined) =>
      id ? enrichedPlayers.find((p) => p.id === id) : undefined,
    [enrichedPlayers]
  );

  const getMatchPlayers = useCallback(
    (matchId: string) => {
      return state.matchPlayers
        .filter((mp) => mp.match_id === matchId)
        .map((mp) => {
          const player = enrichedPlayers.find((p) => p.id === mp.player_id);
          return player ? { ...mp, player } : null;
        })
        .filter((x): x is MatchPlayer & { player: Player } => x !== null);
    },
    [state.matchPlayers, enrichedPlayers]
  );

  const getMatchWaitlist = useCallback(
    (matchId: string) => {
      return state.matchWaitlist
        .filter((wl) => wl.match_id === matchId)
        .sort((a, b) => {
          const tDiff =
            new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime();
          if (tDiff !== 0) return tDiff;
          return (a.seq ?? 0) - (b.seq ?? 0);
        })
        .map((wl) => {
          const player = enrichedPlayers.find((p) => p.id === wl.player_id);
          return player ? { ...wl, player } : null;
        })
        .filter(
          (x): x is MatchWaitlistEntry & { player: Player } => x !== null
        )
        .map((entry, idx) => ({
          ...entry,
          position: idx + 1,
        }));
    },
    [state.matchWaitlist, enrichedPlayers]
  );

  const getMatchVotes = useCallback(
    (matchId: string) => state.votes.filter((v) => v.match_id === matchId),
    [state.votes]
  );

  const getPlayerCareerStats = useCallback(
    (playerId: string): PlayerCareerStats =>
      calculateCareerStats(playerId, state.matches, state.matchPlayers),
    [state.matches, state.matchPlayers]
  );

  const getPlayerBonusBreakdown = useCallback(
    (playerId: string): PerformanceBonusBreakdown =>
      computePlayerPerformanceBonus(
        playerId,
        state.matches,
        state.matchPlayers
      ),
    [state.matches, state.matchPlayers]
  );

  const value = useMemo<FutStoreContextValue>(
    () => ({
      hydrated,
      players: enrichedPlayers,
      matches: state.matches,
      matchPlayers: state.matchPlayers,
      matchWaitlist: state.matchWaitlist,
      votes: state.votes,
      ratings: state.ratings,
      ratingHistory: state.ratingHistory,
      subscribers: state.subscribers,
      specialCards: state.specialCards,
      isAdmin,
      currentPlayer,
      voterFingerprint,
      loginAdmin,
      logoutAdmin,
      registerPlayer,
      loginPlayer,
      logoutPlayer,
      updateOwnProfile,
      upsertPlayer,
      deletePlayer,
      createMatch,
      updateMatchDetails,
      deleteMatch,
      joinOrSwitchTeam,
      leaveMatch,
      adminAddPlayerToMatch,
      adminRemovePlayerFromMatch,
      adminReplaceMatchPlayer,
      reopenMatch,
      clearMatchVotes,
      autoBalanceMatchTeams,
      swapMatchPlayerTeam,
      updateMatchScoreAndGoals,
      openMatchVoting,
      closeMatchVotingAndFinish,
      castMvpVote,
      hasCurrentPlayerVotedInMatch,
      getMatchRatings,
      getPlayerRatingHistory,
      addSubscriber,
      getPlayerById,
      getMatchPlayers,
      getMatchWaitlist,
      getMatchVotes,
      getPlayerCareerStats,
      getPlayerBonusBreakdown,
    }),
    [
      hydrated,
      enrichedPlayers,
      state,
      isAdmin,
      currentPlayer,
      voterFingerprint,
      loginAdmin,
      logoutAdmin,
      registerPlayer,
      loginPlayer,
      logoutPlayer,
      updateOwnProfile,
      upsertPlayer,
      deletePlayer,
      createMatch,
      updateMatchDetails,
      deleteMatch,
      joinOrSwitchTeam,
      leaveMatch,
      adminAddPlayerToMatch,
      adminRemovePlayerFromMatch,
      adminReplaceMatchPlayer,
      reopenMatch,
      clearMatchVotes,
      autoBalanceMatchTeams,
      swapMatchPlayerTeam,
      updateMatchScoreAndGoals,
      openMatchVoting,
      closeMatchVotingAndFinish,
      castMvpVote,
      hasCurrentPlayerVotedInMatch,
      getMatchRatings,
      getPlayerRatingHistory,
      addSubscriber,
      getPlayerById,
      getMatchPlayers,
      getMatchWaitlist,
      getMatchVotes,
      getPlayerCareerStats,
      getPlayerBonusBreakdown,
    ]
  );

  return (
    <FutStoreContext.Provider value={value}>
      {children}
    </FutStoreContext.Provider>
  );
}

export function useFutStore() {
  const ctx = useContext(FutStoreContext);
  if (!ctx) {
    throw new Error("useFutStore must be used inside FutStoreProvider");
  }
  return ctx;
}
