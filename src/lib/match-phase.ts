import type { Match } from "@/types/fut";

export type EffectiveMatchPhase = "signup_open" | "voting_open" | "finished";

/**
 * Determines whether a match has already been played (or started):
 * - Explicitly finished or voting_open, OR
 * - Scheduled match whose kickoff time has already arrived.
 */
export function isMatchPlayed(
  match: Pick<Match, "status" | "match_date">,
  nowMs: number = Date.now()
): boolean {
  if (match.status === "finished" || match.status === "voting_open") {
    return true;
  }
  return nowMs >= new Date(match.match_date).getTime();
}

/**
 * Determines the live phase of a match:
 * - finished -> closed manually by Admin (moves from Home to Rankings/History)
 * - voting_open -> "Partido Jugado · Votación Abierta" (stays visible on Home & /vote until Admin closes it)
 * - signup_open -> "Convocatoria Abierta" before kickoff time
 */
export function getEffectiveMatchPhase(
  match: Pick<Match, "status" | "match_date">,
  nowMs: number = Date.now()
): EffectiveMatchPhase {
  if (match.status === "finished") return "finished";
  if (isMatchPlayed(match, nowMs)) return "voting_open";
  return "signup_open";
}

export function getVotingRemainingLabel(
  _match?: Pick<Match, "match_date">,
  _nowMs?: number
): string {
  return "Abierta hasta cierre del Admin";
}
