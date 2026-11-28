import { describe, expect, it } from 'vitest';
import { isBallotComplete, pruneRanking } from '@/lib/ballot';

const movies = (...ids: string[]) => ids.map((id) => ({ id }));

describe('pruneRanking', () => {
	it('drops ids that are not nominated movies, preserving order', () => {
		expect(pruneRanking(['a', 'ghost', 'b'], movies('a', 'b', 'c'))).toEqual(['a', 'b']);
	});

	it('drops every id when the nomination set is empty', () => {
		expect(pruneRanking(['a', 'b'], [])).toEqual([]);
	});

	it('returns the same reference when nothing changed', () => {
		const ranking = ['a', 'b'];
		expect(pruneRanking(ranking, movies('a', 'b', 'c'))).toBe(ranking);
	});
});

describe('isBallotComplete', () => {
	it('is false with no nominated movies', () => {
		expect(isBallotComplete([], [])).toBe(false);
	});

	it('is false while any movie is unranked', () => {
		expect(isBallotComplete(['a', 'b'], movies('a', 'b', 'c'))).toBe(false);
	});

	it('is true when every movie is ranked', () => {
		expect(isBallotComplete(['c', 'a', 'b'], movies('a', 'b', 'c'))).toBe(true);
	});

	// The reported bug: a phantom id left over from a replaced nomination made
	// ranking.length equal movies.length, so the length-only gate enabled
	// Submit with a movie still unranked.
	it('is false when a phantom id pads the ranking to the right length', () => {
		expect(isBallotComplete(['a', 'b', 'c', 'ghost'], movies('a', 'b', 'c', 'd'))).toBe(false);
	});
});
