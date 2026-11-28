import type { IrvRound } from '@/lib/voting';
// ─── Domain Types ────────────────────────────────────────────────────────────

export type PeerId = string;

export type VotingMethod = 'irv' | 'borda' | 'schulze' | 'ranked-pairs';

export type Phase = 'nominations' | 'voting' | 'results';

export interface PollSettings {
	hostId: PeerId;
	/** Optional display title, set and edited by the host at any time. */
	title?: string;
	maxNominationsPerUser?: number;
	/** Minutes after poll creation when voting closes automatically. Defaults to 1 week. */
	deadlineMinutes?: number;
	/** Absolute deadline (ms since epoch). When set it takes precedence over
	 * deadlineMinutes, and the host may change it at any time — including to
	 * extend a poll whose deadline already passed. */
	deadlineAt?: number;
	/** Method used to decide the winner. Defaults to instant runoff. */
	votingMethod?: VotingMethod;
}

export interface Movie {
	id: string;
	title: string;
	nominatedBy: PeerId[];
	tmdbId?: number;
	year?: number;
	posterPath?: string;
	genreIds?: number[];
	rating?: number;
	overview?: string;
}

/** A single event in the shared, append-only event log */
export type PollEvent =
	| { type: 'poll_created'; peerId: PeerId; settings: PollSettings; timestamp: number }
	| { type: 'peer_joined'; peerId: PeerId; name: string; timestamp: number }
	| { type: 'nomination'; peerId: PeerId; movie: Movie; timestamp: number }
	| { type: 'phase_advanced'; peerId: PeerId; timestamp: number }
	| { type: 'peer_revoked'; peerId: PeerId; revokedPeerId: PeerId; timestamp: number }
	| { type: 'ballot'; peerId: PeerId; ranking: string[]; timestamp: number };

/** Reduced state computed from the event log */
export interface PollState {
	phase: Phase;
	hostId: PeerId | null;
	createdAt: number | null;
	settings: PollSettings | null;
	/** Effective deadline (ms since epoch): settings.deadlineAt when set,
	 * otherwise createdAt + deadlineMinutes. null until the poll is loaded. */
	deadlineAt: number | null;
	peers: Record<PeerId, { name: string }>;
	movies: Movie[];
	ballots: Record<PeerId, string[]>;
	winner: Movie[];
	finalTally: Map<string, { primary: number; transferred: number }>;
	eliminatedVotes: Map<string, number>;
	/** Instant runoff only: full round-by-round record for the results page. */
	rounds?: IrvRound[];
}
