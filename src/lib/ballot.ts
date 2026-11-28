/**
 * Ballot-ranking helpers.
 *
 * The ranking a user builds is persisted in localStorage while nominations
 * can still change: a nomination can be removed (host revokes the
 * participant) or replaced, and a replacement always gets a fresh random
 * id. Any id that is no longer among the poll's movies is a phantom: it
 * renders as nothing, but still counts toward `ranking.length`. Gating
 * Submit on a bare length comparison then enables the button before every
 * visible movie is ranked, and the phantom id is submitted with the ballot
 * (the security rules only require a list of unique ids).
 */

/** Drop ids that do not match a currently nominated movie. Returns the
 * original array reference when nothing changed. */
export function pruneRanking(ranking: string[], movies: ReadonlyArray<{ id: string }>): string[] {
	const ids = new Set(movies.map((m) => m.id));
	const kept = ranking.filter((id) => ids.has(id));
	return kept.length === ranking.length ? ranking : kept;
}

/** A ballot may be submitted only when every nominated movie is ranked.
 * Extra (phantom) ids never satisfy the requirement. */
export function isBallotComplete(ranking: string[], movies: ReadonlyArray<{ id: string }>): boolean {
	if (movies.length === 0) return false;
	const ranked = new Set(ranking);
	return movies.every((m) => ranked.has(m.id));
}
