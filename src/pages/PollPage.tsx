import { usePoll } from '@/hooks/usePoll';
import { Button } from '@/components/ui/button';
import { MovieSearch, type MovieData } from '@/components/MovieSearch';
import { VoteChart, SCORE_NOTES, SCORE_UNITS } from '@/components/VoteChart';
import { IrvResults } from '@/components/IrvResults';
import { posterUrl, getGenreNames, getImdbId } from '@/lib/tmdb';
import { VOTING_METHODS } from '@/lib/voting';
import { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowLeft, ChevronUp, ChevronDown, Clock, Loader2, Users } from 'lucide-react';
import type { Movie, PeerId } from '@/types';
import { fromDateTimeLocalValue, toDateTimeLocalValue, type CreatePollSettings } from '@/lib/pollSettings';
import type { Phase } from '@/types';
import { storageKey, saveDisplayName } from '@/lib/identity';
import { isBallotComplete, pruneRanking } from '@/lib/ballot';
import { renameEverywhere, setPollDeadline, setPollTitle } from '@/lib/pollStore';

function nominatorNames(nominatedBy: PeerId[], peers: Record<PeerId, { name: string }>): string {
	return nominatedBy.map((id) => peers[id]?.name ?? '?').join(' & ');
}

interface Props {
	pollCode: string;
	displayName: string;
	autoShare?: boolean;
	isHost?: boolean;
	createSettings?: CreatePollSettings;
	onLeave?: () => void;
	onSetName?: (name: string) => void;
}

function Poster({ movie, size = 'sm' }: { movie: Movie; size?: 'sm' | 'md' }) {
	const dims =
		size === 'md'
			? { width: '3.5rem', height: '5.25rem' }
			: { width: '2.75rem', height: '4.125rem' };
	return (
		<div
			className="flex flex-shrink-0 items-center justify-center overflow-hidden rounded"
			style={{ ...dims, background: 'oklch(1 0 0 / 6%)' }}
		>
			{movie.posterPath ? (
				<img
					src={posterUrl(movie.posterPath, 'w92')}
					alt={movie.title}
					className="h-full w-full object-cover"
					loading="lazy"
				/>
			) : (
				<span className="text-sm">🎬</span>
			)}
		</div>
	);
}

function ordinal(n: number): string {
	if (n === 1) return '1st';
	if (n === 2) return '2nd';
	if (n === 3) return '3rd';
	return `${n}th`;
}

function RankBanner({ rank }: { rank: number }) {
	return (
		<div
			className="absolute top-0 left-0 overflow-hidden rounded-tl-xl pointer-events-none"
			style={{ width: '44px', height: '44px' }}
		>
			<div
				className="absolute text-center font-bold leading-none whitespace-nowrap"
				style={{
					background: 'oklch(0.8 0.12 160 / 0.72)',
					color: 'oklch(0.17 0.03 160)',
					fontSize: '10px',
					letterSpacing: '0.03em',
					width: '60px',
					padding: '2px 0',
					top: '10px',
					left: '-16px',
					transform: 'rotate(-45deg)',
				}}
			>
				{ordinal(rank)}
			</div>
		</div>
	);
}

function pollStatusText(phase: Phase, peerCount: number, ballotCount: number, nominationCount: number): string {
	if (peerCount <= 1) return "You're the only one here";
	if (phase === 'nominations') return `${peerCount} joined · ${nominationCount} nominated`;
	if (phase === 'voting') return `${peerCount} joined · ${ballotCount} voted`;
	return `${peerCount} joined · voting closed`;
}

/** Whether a participant has done the action the current stage asks of them, plus its label. */
function participantStatus(
	phase: Phase,
	peerId: PeerId,
	movies: Movie[],
	ballots: Record<PeerId, string[]>,
): { done: boolean; label: string } {
	if (phase === 'nominations') {
		const nominated = movies.some((m) => m.nominatedBy.includes(peerId));
		return nominated ? { done: true, label: 'Nominated' } : { done: false, label: 'Not nominated yet' };
	}
	const voted = Boolean(ballots[peerId]);
	if (phase === 'voting') return voted ? { done: true, label: 'Voted' } : { done: false, label: 'Not voted yet' };
	return voted ? { done: true, label: 'Voted' } : { done: false, label: 'Did not vote' };
}

interface MovieDetailsModalProps {
	movie: Movie | null;
	onClose: () => void;
	peerName?: string;
	onNominate?: () => void;
	userNominationCount?: number;
	maxNominationsPerUser?: number;
}

function MovieDetailsModal({ movie, onClose, peerName, onNominate, userNominationCount = 0, maxNominationsPerUser = 1 }: MovieDetailsModalProps) {
	const [genres, setGenres] = useState<string[]>([]);
	const [imdbId, setImdbId] = useState<string | null>(null);

	useEffect(() => {
		if (movie?.genreIds) {
			getGenreNames(movie.genreIds).then(setGenres);
		}
	}, [movie?.genreIds]);

	useEffect(() => {
		setImdbId(null);
		if (movie?.tmdbId) {
			getImdbId(movie.tmdbId).then(setImdbId);
		}
	}, [movie?.tmdbId]);

	if (!movie) return null;

	const rating = movie.rating ? Math.round(movie.rating * 10) / 10 : null;

	return (
		<div
			className="fixed inset-0 z-50 flex md:items-center md:justify-center p-0 md:p-4"
			style={{ background: 'oklch(0 0 0 / 0.6)' }}
			onClick={onClose}
		>
			<div
				className="glass-card w-full h-screen md:h-auto md:max-h-[80vh] md:max-w-2xl overflow-y-auto flex flex-col md:rounded-xl rounded-none"
				onClick={(e) => e.stopPropagation()}
			>
				{/* Header with buttons */}
				<div className="flex items-center justify-between gap-3 border-b border-white/10 p-6">
					<button
						className="rounded-lg px-4 py-2 text-sm font-medium transition-colors"
						style={{
							background: 'oklch(0.8 0.12 160 / 0.15)',
							color: 'oklch(0.8 0.12 160)',
						}}
						onClick={onClose}
					>
						Back
					</button>
					{onNominate && (
						<button
							className="rounded-lg px-4 py-2 text-sm font-medium transition-colors"
							style={{
								background: 'oklch(0.8 0.12 160)',
								color: 'oklch(0.17 0.03 160)',
							}}
							onClick={onNominate}
						>
							Nominate{maxNominationsPerUser > 1 ? ` (${userNominationCount + 1}/${maxNominationsPerUser})` : ''}
						</button>
					)}
				</div>

				{/* Content */}
				<div className="flex flex-col md:flex-row gap-5 overflow-y-auto p-6">
					{/* Poster */}
					<div className="flex justify-center md:justify-start md:flex-shrink-0">
						{movie.posterPath ? (
							<img
								src={posterUrl(movie.posterPath, 'w185')}
								alt={movie.title}
								className="rounded-xl object-cover"
								style={{ width: '150px', height: '225px' }}
							/>
						) : (
							<div
								className="flex items-center justify-center rounded-xl text-4xl"
								style={{ width: '150px', height: '225px', background: 'oklch(1 0 0 / 6%)' }}
							>
								🎬
							</div>
						)}
					</div>

					{/* Right: Details */}
					<div className="min-w-0 flex-1">
						<h2 className="text-xl font-bold leading-tight">{movie.title}</h2>

						{movie.year && (
							<p className="mt-1 text-sm text-muted-foreground">{movie.year}</p>
						)}

						{rating && (
							<p className="mt-2 text-sm">
								<span className="font-semibold" style={{ color: 'oklch(0.8 0.12 160)' }}>
									★ {rating}
								</span>
								<span className="text-muted-foreground">/10</span>
							</p>
						)}

						{imdbId && (
							<a
								href={`https://www.imdb.com/title/${imdbId}/`}
								target="_blank"
								rel="noopener noreferrer"
								className="mt-2 inline-flex items-center gap-1 text-sm font-medium hover:underline"
								style={{ color: 'oklch(0.8 0.12 160)' }}
							>
								View on IMDb ↗
							</a>
						)}

						{genres.length > 0 && (
							<div className="mt-3 flex flex-wrap gap-2">
								{genres.map((genre) => (
									<span
										key={genre}
										className="rounded-full px-2.5 py-1 text-xs font-medium"
										style={{
											background: 'oklch(0.8 0.12 160 / 0.12)',
											color: 'oklch(0.8 0.12 160)',
											border: '1px solid oklch(0.8 0.12 160 / 0.25)',
										}}
									>
										{genre}
									</span>
								))}
							</div>
						)}

						{movie.overview && (
							<>
								<p className="mt-4 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
									Plot
								</p>
								<p className="mt-2 text-sm leading-relaxed text-muted-foreground">
									{movie.overview}
								</p>
							</>
						)}

						{peerName && (
							<p className="mt-4 text-xs text-muted-foreground">
								Nominated by <span className="font-medium">{peerName}</span>
							</p>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}

function GenreTagsSm({ genreIds }: { genreIds: number[] }) {
	const [genres, setGenres] = useState<string[]>([]);

	useEffect(() => {
		getGenreNames(genreIds).then(setGenres);
	}, [genreIds]);

	if (genres.length === 0) return null;

	return (
		<div className="mt-1 flex flex-wrap gap-1">
			{genres.slice(0, 2).map((genre) => (
				<span
					key={genre}
					className="rounded px-1.5 py-0.5 text-[10px] font-medium opacity-70"
					style={{
						background: 'oklch(0.8 0.12 160 / 0.1)',
						color: 'oklch(0.8 0.12 160)',
					}}
				>
					{genre}
				</span>
			))}
			{genres.length > 2 && (
				<span className="text-[10px] opacity-50">+{genres.length - 2}</span>
			)}
		</div>
	);
}

function ShareModal({ pollCode, onClose }: { pollCode: string; onClose: () => void }) {
	const url = `${window.location.origin}${window.location.pathname}#/${pollCode}`;
	const [copied, setCopied] = useState(false);
	const canShare = typeof navigator.share === 'function';

	function copyUrl() {
		navigator.clipboard.writeText(url).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		});
	}

	function shareUrl() {
		navigator.share({ title: 'Movie Poll', url });
	}

	return (
		<div
			className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
			style={{ background: 'oklch(0 0 0 / 0.6)' }}
			onClick={onClose}
		>
			<div
				className="glass-card w-full md:max-w-sm rounded-t-2xl md:rounded-2xl p-6 flex flex-col gap-5"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="flex items-center justify-between">
					<p className="text-sm font-semibold">Invite to poll</p>
					<button
						className="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none"
						onClick={onClose}
					>
						✕
					</button>
				</div>

				<div className="flex justify-center">
					<div className="flex flex-col items-center gap-1">
						<span className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Room code</span>
						<span className="font-mono text-4xl font-bold tracking-[0.18em] text-center">{pollCode}</span>
					</div>
				</div>

				<div className="flex justify-center">
					<div className="rounded-xl p-3" style={{ background: 'oklch(1 0 0)' }}>
						<QRCodeSVG value={url} size={180} />
					</div>
				</div>

				<div
					className="flex items-center gap-2 rounded-lg px-3 py-2"
					style={{ background: 'oklch(1 0 0 / 0.06)', border: '1px solid oklch(1 0 0 / 0.1)' }}
				>
					<span className="flex-1 truncate font-mono text-xs text-muted-foreground">{url}</span>
					<button
						className="shrink-0 rounded px-2 py-1 text-xs font-medium transition-colors"
						style={{
							background: copied ? 'oklch(0.8 0.12 160 / 0.2)' : 'oklch(0.8 0.12 160 / 0.1)',
							color: 'oklch(0.8 0.12 160)',
						}}
						onClick={copyUrl}
					>
						{copied ? '✓ Copied' : 'Copy'}
					</button>
				</div>

				{canShare && (
					<button
						className="w-full rounded-xl py-3 text-sm font-medium transition-colors"
						style={{ background: 'oklch(0.8 0.12 160)', color: 'oklch(0.17 0.03 160)' }}
						onClick={shareUrl}
					>
						Share via…
					</button>
				)}
			</div>
		</div>
	);
}

const DEADLINE_EDIT_OPTIONS: Array<{ minutes: number; label: string }> = [
	{ minutes: 60, label: 'In 1 hour' },
	{ minutes: 720, label: 'In 12 hours' },
	{ minutes: 1440, label: 'In 1 day' },
	{ minutes: 4320, label: 'In 3 days' },
	{ minutes: 10080, label: 'In 1 week' },
	{ minutes: 20160, label: 'In 2 weeks' },
];

function PollSettingsModal({
	currentTitle,
	settings,
	deadlineAt,
	phase,
	onSave,
	onCancel,
}: {
	currentTitle: string;
	settings: { maxNominationsPerUser: number; votingMethod: string } | null;
	/** Current effective deadline (ms since epoch). */
	deadlineAt: number | null;
	phase: Phase;
	/** newDeadlineAt is null when the host kept the current deadline. */
	onSave: (title: string, newDeadlineAt: number | null) => void;
	onCancel: () => void;
}) {
	const [title, setTitle] = useState(currentTitle);
	// 'keep' leaves the deadline untouched; 'custom' shows a date & time picker.
	const [deadlineChoice, setDeadlineChoice] = useState<string>('keep');
	const [customDeadline, setCustomDeadline] = useState<number>(
		deadlineAt ?? Date.now() + 7 * 24 * 60 * 60_000,
	);
	const newDeadlineAt =
		deadlineChoice === 'keep'
			? null
			: deadlineChoice === 'custom'
				? customDeadline
				: Date.now() + parseInt(deadlineChoice, 10) * 60_000;
	const deadlineInvalid = newDeadlineAt !== null && newDeadlineAt <= Date.now();
	const formatDeadline = (ms: number) =>
		new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	return (
		<div
			className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
			style={{ background: 'oklch(0 0 0 / 0.6)', backdropFilter: 'blur(4px)' }}
			onClick={onCancel}
		>
			<div
				className="glass-card w-full md:max-w-sm rounded-t-2xl md:rounded-2xl p-6 flex flex-col gap-4"
				onClick={(e) => e.stopPropagation()}
			>
				<p className="font-semibold text-base">Poll settings</p>
				<div className="space-y-2">
					<label
						className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground"
						htmlFor="editPollTitle"
					>
						Poll title (optional)
					</label>
					<input
						id="editPollTitle"
						className="cinema-input"
						value={title}
						maxLength={100}
						autoFocus
						placeholder="e.g. Friday Movie Night"
						onChange={(e) => setTitle(e.target.value)}
						onKeyDown={(e) => { if (e.key === 'Enter' && !deadlineInvalid) onSave(title.trim(), newDeadlineAt); }}
					/>
					<p className="text-[11px] text-muted-foreground">
						Only you (the host) can set or change it. Everyone sees updates right away. Leave it empty to remove the title.
					</p>
				</div>
				<div className="space-y-2">
					<label
						className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground"
						htmlFor="editPollDeadline"
					>
						Voting deadline
					</label>
					{phase === 'results' && (
						<p className="text-[11px] text-muted-foreground">
							Voting has closed. Choosing a new deadline reopens voting so more votes can come in.
						</p>
					)}
					<select
						id="editPollDeadline"
						className="cinema-input"
						value={deadlineChoice}
						onChange={(e) => setDeadlineChoice(e.target.value)}
					>
						<option value="keep">
							{deadlineAt !== null
								? `Keep current (${formatDeadline(deadlineAt)})`
								: 'Keep current'}
						</option>
						{DEADLINE_EDIT_OPTIONS.map((option) => (
							<option key={option.minutes} value={option.minutes}>
								{option.label}
							</option>
						))}
						<option value="custom">Custom date &amp; time…</option>
					</select>
					{deadlineChoice === 'custom' && (
						<input
							id="editPollDeadlineCustom"
							type="datetime-local"
							className="cinema-input"
							min={toDateTimeLocalValue(Date.now())}
							value={toDateTimeLocalValue(customDeadline)}
							onChange={(e) => {
								const ms = fromDateTimeLocalValue(e.target.value);
								if (!isNaN(ms)) setCustomDeadline(ms);
							}}
						/>
					)}
					{deadlineInvalid && (
						<p className="text-[11px]" style={{ color: 'oklch(0.75 0.15 25)' }}>
							Choose a future date and time.
						</p>
					)}
					<p className="text-[11px] text-muted-foreground">
						Only you (the host) can change it — including extending it after it has passed.
					</p>
				</div>
				{settings && (
					<div className="space-y-1.5 rounded-xl p-3 text-xs text-muted-foreground" style={{ background: 'oklch(1 0 0 / 0.04)' }}>
						<p className="flex justify-between"><span>Max nominations per person</span><span className="font-medium text-foreground/80">{settings.maxNominationsPerUser}</span></p>
						<p className="flex justify-between"><span>Voting method</span><span className="font-medium text-foreground/80">{settings.votingMethod.toUpperCase()}</span></p>
						<p className="pt-1 text-[10px] opacity-70">These are fixed once the poll is created.</p>
					</div>
				)}
				<div className="flex gap-3">
					<button
						className="flex-1 rounded-xl py-2.5 text-sm font-medium"
						style={{ background: 'oklch(1 0 0 / 0.07)', color: 'oklch(1 0 0 / 0.7)' }}
						onClick={onCancel}
					>Cancel</button>
					<button
						className="flex-1 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-30"
						style={{ background: 'oklch(0.8 0.12 160)', color: 'oklch(0.17 0.03 160)' }}
						disabled={deadlineInvalid}
						onClick={() => onSave(title.trim(), newDeadlineAt)}
					>Save</button>
				</div>
			</div>
		</div>
	);
}

function NameEditModal({ current, onSave, onCancel }: { current: string; onSave: (name: string) => void; onCancel: () => void }) {
	const [name, setName] = useState(current);
	return (
		<div
			className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
			style={{ background: 'oklch(0 0 0 / 0.6)', backdropFilter: 'blur(4px)' }}
			onClick={onCancel}
		>
			<div
				className="glass-card w-full md:max-w-sm rounded-t-2xl md:rounded-2xl p-6 flex flex-col gap-4"
				onClick={(e) => e.stopPropagation()}
			>
				<p className="font-semibold text-base">Change your name</p>
				<input
					className="cinema-input"
					value={name}
					autoFocus
					onChange={(e) => setName(e.target.value)}
					onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) onSave(name.trim()); }}
				/>
				<div className="flex gap-3">
					<button
						className="flex-1 rounded-xl py-2.5 text-sm font-medium"
						style={{ background: 'oklch(1 0 0 / 0.07)', color: 'oklch(1 0 0 / 0.7)' }}
						onClick={onCancel}
					>Cancel</button>
					<button
						className="flex-1 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-30"
						style={{ background: 'oklch(0.8 0.12 160)', color: 'oklch(0.17 0.03 160)' }}
						disabled={!name.trim()}
						onClick={() => name.trim() && onSave(name.trim())}
					>Save</button>
				</div>
			</div>
		</div>
	);
}

function PhaseConfirmModal({
	phase, nominationCount, ballotCount, peerCount, onConfirm, onCancel,
}: {
	phase: 'nominations' | 'voting';
	nominationCount: number;
	ballotCount: number;
	peerCount: number;
	onConfirm: () => void;
	onCancel: () => void;
}) {
	const isNominations = phase === 'nominations';
	const stat = isNominations
		? { label: 'people nominated', value: nominationCount }
		: { label: 'people voted', value: ballotCount };
	const canConfirm = isNominations ? nominationCount >= 2 : ballotCount > 0;
	const blocker = isNominations
		? nominationCount < 2 ? 'At least 2 nominations are needed to start voting.' : null
		: ballotCount === 0 ? 'No votes have been submitted yet.' : null;

	return (
		<div
			className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
			style={{ background: 'oklch(0 0 0 / 0.6)', backdropFilter: 'blur(4px)' }}
			onClick={onCancel}
		>
			<div
				className="glass-card w-full md:max-w-sm rounded-t-2xl md:rounded-2xl p-6 flex flex-col gap-4"
				onClick={(e) => e.stopPropagation()}
			>
				<p className="font-semibold text-base">
					{isNominations ? 'Start voting?' : 'Reveal results?'}
				</p>

				<div
					className="rounded-xl px-4 py-3 flex items-center justify-between"
					style={{ background: 'oklch(1 0 0 / 0.05)', border: '1px solid oklch(1 0 0 / 0.1)' }}
				>
					<span className="text-sm text-muted-foreground">{stat.label}</span>
					<span className="font-semibold tabular-nums">{stat.value} / {peerCount}</span>
				</div>

				{blocker && (
					<p className="text-sm text-muted-foreground/70">{blocker}</p>
				)}

				<div className="flex gap-3">
					<button
						className="flex-1 rounded-xl py-2.5 text-sm font-medium transition-colors"
						style={{ background: 'oklch(1 0 0 / 0.07)', color: 'oklch(1 0 0 / 0.7)' }}
						onClick={onCancel}
					>
						Cancel
					</button>
					<button
						className="flex-1 rounded-xl py-2.5 text-sm font-semibold transition-all disabled:opacity-30"
						style={canConfirm ? { background: 'oklch(0.8 0.12 160)', color: 'oklch(0.17 0.03 160)' } : { background: 'oklch(1 0 0 / 0.07)', color: 'oklch(1 0 0 / 0.4)' }}
						disabled={!canConfirm}
						onClick={onConfirm}
					>
						{isNominations ? 'Start voting' : 'Reveal results'}
					</button>
				</div>
			</div>
		</div>
	);
}

interface PeopleSheetProps {
	peers: Record<PeerId, { name: string }>;
	hostId: PeerId | null;
	selfId: PeerId;
	isHost: boolean;
	phase: Phase;
	movies: Movie[];
	ballots: Record<PeerId, string[]>;
	confirmRevoke: PeerId | null;
	onConfirmRevoke: (id: PeerId | null) => void;
	onRevoke: (id: PeerId) => void;
	onClose: () => void;
}

function PeopleSheet({ peers, hostId, selfId, isHost, phase, movies, ballots, confirmRevoke, onConfirmRevoke, onRevoke, onClose }: PeopleSheetProps) {
	const entries = Object.entries(peers);
	const sheetRef = useRef<HTMLDivElement>(null);
	const closeRef = useRef(onClose);
	closeRef.current = onClose;
	useEffect(() => {
		const previousFocus = document.activeElement as HTMLElement | null;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		const sheet = sheetRef.current;
		sheet?.querySelector<HTMLButtonElement>('button')?.focus();
		function handleKey(event: KeyboardEvent) {
			if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
			if (event.key !== 'Tab' || !sheet) return;
			const buttons = Array.from(sheet.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
			const first = buttons[0], last = buttons[buttons.length - 1];
			if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
			else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
		}
		document.addEventListener('keydown', handleKey);
		return () => {
			document.body.style.overflow = previousOverflow;
			document.removeEventListener('keydown', handleKey);
			previousFocus?.focus();
		};
	}, []);
	return (
		<div
			className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
			style={{ background: 'oklch(0 0 0 / 0.6)', backdropFilter: 'blur(4px)' }}
			onClick={onClose}
		>
			<div
				ref={sheetRef}
				className="glass-card w-full md:max-w-sm max-h-[85svh] rounded-t-2xl md:rounded-2xl p-6 flex flex-col gap-4"
				onClick={(e) => e.stopPropagation()}
				role="dialog"
				aria-modal="true"
				aria-label="People in this poll"
			>
				<div className="flex items-center justify-between">
					<p className="font-semibold text-base">People — {entries.length}</p>
					<button
						className="opacity-50 transition-opacity hover:opacity-100"
						onClick={onClose}
						aria-label="Close"
					>
						✕
					</button>
				</div>
				<ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
					{entries.map(([id, peer]) => {
						const { done, label } = participantStatus(phase, id, movies, ballots);
						const colour = done ? 'oklch(0.75 0.16 160)' : 'oklch(0.72 0.01 265)';
						return (
							<li
								key={id}
								className="flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5"
								style={{
									background: 'oklch(1 0 0 / 0.05)',
									border: `1px solid ${done ? 'oklch(0.75 0.16 160 / 0.45)' : 'oklch(1 0 0 / 0.09)'}`,
								}}
							>
								<span
									className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
									style={{ background: colour }}
									aria-hidden="true"
								/>
								<span className="min-w-0 flex-1">
									<span className="block break-words text-sm font-medium">
										{peer.name}
										{id === selfId ? ' (you)' : ''}
										{id === hostId ? ' 👑' : ''}
									</span>
									<span className="block text-xs font-medium" style={{ color: colour }}>
										{label}
									</span>
								</span>
								{isHost && id !== selfId && (
									confirmRevoke === id ? (
										<span className="flex items-center gap-1.5 text-xs">
											<button
												className="font-semibold"
												style={{ color: 'oklch(0.62 0.22 25)' }}
												onClick={() => { onRevoke(id); onConfirmRevoke(null); }}
											>
												Remove
											</button>
											<button className="opacity-60 hover:opacity-100" onClick={() => onConfirmRevoke(null)}>
												Keep
											</button>
										</span>
									) : (
										<button
											className="opacity-40 transition-opacity hover:opacity-90"
											title={`Remove ${peer.name} and their nominations and votes`}
											aria-label={`Remove ${peer.name}`}
											onClick={() => onConfirmRevoke(id)}
										>
											✕
										</button>
									)
								)}
							</li>
						);
					})}
				</ul>
			</div>
		</div>
	);
}

/** Shown until the poll has loaded; offers a reload if the server stays unreachable. */
function PollLoading({ failed = false }: { failed?: boolean }) {
	const [slow, setSlow] = useState(false);
	useEffect(() => {
		const t = setTimeout(() => setSlow(true), 12_000);
		return () => clearTimeout(t);
	}, []);
	const stuck = slow || failed;
	return (
		<div
			className="mx-auto flex min-h-svh w-full max-w-lg flex-col items-center justify-center gap-3 px-6 text-center"
			role="status"
			aria-live="polite"
		>
			{!failed && <Loader2 className="h-6 w-6 animate-spin opacity-70" aria-hidden="true" />}
			<p className="text-sm opacity-70">
				{failed
					? "Couldn't load this poll. Check your connection and reload."
					: slow
						? 'Still trying to reach the server. Check your connection.'
						: 'Loading poll…'}
			</p>
			{stuck && (
				<Button className="rounded-xl" onClick={() => window.location.reload()}>
					Reload
				</Button>
			)}
		</div>
	);
}

export function PollPage({ pollCode, displayName, autoShare = false, isHost = false, createSettings, onLeave: _onLeave }: Props) {
	const [localDisplayName, setLocalDisplayName] = useState(displayName);
	// Follow an externally adopted name (e.g. the account-level registry
	// resolving a canonical name set on another device).
	useEffect(() => setLocalDisplayName(displayName), [displayName]);
	const { state, selfId, loading, loadError, nominateMovie, submitBallot, advancePhase, revokePeer } = usePoll(
		pollCode,
		localDisplayName,
		isHost,
		createSettings,
	);
	const amHost = state.hostId !== null && state.hostId === selfId;
	const [ranking, setRanking] = useState<string[]>(() => {
		try {
			const stored = localStorage.getItem(storageKey(`ranking.${pollCode}`));
			return stored ? (JSON.parse(stored) as string[]) : [];
		} catch { return []; }
	});
	const [draggedId, setDraggedId] = useState<string | null>(null);
	const [insertBeforeId, setInsertBeforeId] = useState<string | null>(null);
	const dragStartTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
	const [pendingNomination, setPendingNomination] = useState<MovieData | null>(null);
	const [shareOpen, setShareOpen] = useState(autoShare);
	const [confirmPhase, setConfirmPhase] = useState(false);
	const [nameEditOpen, setNameEditOpen] = useState(false);
	const [titleEditOpen, setTitleEditOpen] = useState(false);
	const [rankingDragActive, setRankingDragActive] = useState(false);
	const [nominationDragOver, setNominationDragOver] = useState(false);
	const [confirmRevoke, setConfirmRevoke] = useState<PeerId | null>(null);
	const [peopleOpen, setPeopleOpen] = useState(false);
	const [deadlineInfoOpen, setDeadlineInfoOpen] = useState(false);
	const [now, setNow] = useState(Date.now());

	useEffect(() => {
		localStorage.setItem(storageKey(`ranking.${pollCode}`), JSON.stringify(ranking));
	}, [ranking, pollCode]);

	// Nominations can change after a movie was ranked (a participant is
	// removed, or a nomination is replaced with a fresh id). Drop ids that no
	// longer match a nominated movie so a phantom id can never count toward
	// the ballot or be submitted with it.
	useEffect(() => {
		if (loading) return;
		setRanking((prev) => pruneRanking(prev, state.movies));
	}, [loading, state.movies]);

	const userNominationCount = state.movies.filter((m) => m.nominatedBy.includes(selfId)).length;
	const maxNominationsPerUser = state.settings?.maxNominationsPerUser ?? 1;
	const canNominate = userNominationCount < maxNominationsPerUser;
	const uniqueNominators = new Set(state.movies.flatMap((m) => m.nominatedBy)).size;
	const hasVoted = Boolean(state.ballots[selfId]);
	const peerCount = Object.keys(state.peers).length;
	const ballotCount = Object.keys(state.ballots).length;
	const currentUserName = localDisplayName || displayName || state.peers[selfId]?.name || 'Guest';
	const statusText = pollStatusText(state.phase, peerCount, ballotCount, uniqueNominators);
	const deadlineAt = state.deadlineAt;

	// Tick while the deadline matters (nominations and voting), so the header
	// countdown stays fresh.
	useEffect(() => {
		if (state.phase === 'results' || deadlineAt === null) return;
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, [state.phase, deadlineAt]);

	function formatCountdown(ms: number): string {
		const mins = Math.ceil(ms / 60_000);
		if (mins < 60) return `${mins}m`;
		const hours = Math.floor(mins / 60);
		if (hours < 48) return mins % 60 === 0 ? `${hours}h` : `${hours}h ${mins % 60}m`;
		const days = Math.floor(hours / 24);
		return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
	}

	function formatExactDeadline(ms: number): string {
		return new Date(ms).toLocaleString(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
		});
	}

	function resetDrag() {
		if (dragStartTimeout.current) { clearTimeout(dragStartTimeout.current); dragStartTimeout.current = null; }
		setDraggedId(null);
		setInsertBeforeId(null);
		setRankingDragActive(false);
		setNominationDragOver(false);
	}

	function addToRanking(id: string) {
		setRanking((prev) => prev.includes(id) ? prev : [...prev, id]);
	}

	function removeFromRanking(id: string) {
		setRanking((prev) => prev.filter((x) => x !== id));
	}

	function moveInRanking(id: string, delta: -1 | 1) {
		setRanking((prev) => {
			const idx = prev.indexOf(id);
			if (idx === -1) return prev;
			const next = idx + delta;
			if (next < 0 || next >= prev.length) return prev;
			const copy = [...prev];
			[copy[idx], copy[next]] = [copy[next], copy[idx]];
			return copy;
		});
	}

	function handleDragStart(e: React.DragEvent, id: string) {
		e.dataTransfer.effectAllowed = 'move';
		try {
			e.dataTransfer.setData('text/plain', id);
		} catch {}
		const currentRanking = ranking;
		dragStartTimeout.current = setTimeout(() => {
			dragStartTimeout.current = null;
			setDraggedId(id);
			const idx = currentRanking.indexOf(id);
			setInsertBeforeId(idx !== -1 ? (currentRanking[idx + 1] ?? null) : null);
		}, 0);
	}

	function handleRankingItemDragOver(e: React.DragEvent, id: string) {
		e.preventDefault();
		e.stopPropagation();
		setRankingDragActive(true);
		const rect = (e.currentTarget as Element).getBoundingClientRect();
		const inTopHalf = e.clientY < rect.top + rect.height / 2;
		if (inTopHalf) {
			setInsertBeforeId(id);
		} else {
			const displayRanking = ranking.filter((rid) => rid !== draggedId);
			const idx = displayRanking.indexOf(id);
			setInsertBeforeId(idx === displayRanking.length - 1 ? null : displayRanking[idx + 1]);
		}
	}

	function handleRankingSectionDragOver(e: React.DragEvent) {
		e.preventDefault();
		setRankingDragActive(true);
	}

	function handleRankingSectionDragLeave(e: React.DragEvent) {
		if (!(e.currentTarget as Element).contains(e.relatedTarget as Node)) {
			setRankingDragActive(false);
			setInsertBeforeId(null);
		}
	}

	function handleRankingSectionDrop(e: React.DragEvent) {
		e.preventDefault();
		if (!draggedId) { resetDrag(); return; }
		setRanking((prev) => {
			const without = prev.filter((id) => id !== draggedId);
			if (insertBeforeId === null) return [...without, draggedId];
			const idx = without.indexOf(insertBeforeId);
			return idx === -1 ? [...without, draggedId] : [...without.slice(0, idx), draggedId, ...without.slice(idx)];
		});
		resetDrag();
	}

	function handleNominationSectionDragOver(e: React.DragEvent) {
		e.preventDefault();
		setNominationDragOver(true);
	}

	function handleNominationSectionDragLeave(e: React.DragEvent) {
		if (!(e.currentTarget as Element).contains(e.relatedTarget as Node))
			setNominationDragOver(false);
	}

	function handleNominationSectionDrop(e: React.DragEvent) {
		e.preventDefault();
		if (draggedId && ranking.includes(draggedId)) removeFromRanking(draggedId);
		resetDrag();
	}

	const settingsModal = titleEditOpen && (
		<PollSettingsModal
			currentTitle={state.settings?.title ?? ''}
			settings={state.settings ? {
				maxNominationsPerUser: state.settings.maxNominationsPerUser ?? 1,
				votingMethod: state.settings.votingMethod ?? 'irv',
			} : null}
			deadlineAt={state.deadlineAt}
			phase={state.phase}
			onSave={(title, newDeadlineAt) => {
				setTitleEditOpen(false);
				if (amHost) {
					void setPollTitle(pollCode, title || null).catch((e) => console.error('set title failed', e));
					if (newDeadlineAt !== null)
						void setPollDeadline(pollCode, newDeadlineAt, { reopen: state.phase === 'results' }).catch((e) => console.error('set deadline failed', e));
				}
			}}
			onCancel={() => setTitleEditOpen(false)}
		/>
	);

	if (state.phase === 'results') {
		const isTie = state.winner.length > 1;
		const votingMethod = state.settings?.votingMethod ?? 'irv';

		return (
			<div className="relative flex min-h-svh flex-col items-center justify-center gap-5 px-6 py-14 text-center">
				<button
					className="absolute left-4 top-4 flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors"
					style={{ background: 'oklch(1 0 0 / 0.07)', color: 'oklch(1 0 0 / 0.6)' }}
					onClick={() => _onLeave?.()}
				>
					<ArrowLeft className="h-4 w-4" aria-hidden="true" />
					Back to home
				</button>
				<div
					className="flex h-20 w-20 items-center justify-center rounded-2xl text-4xl"
					style={{
						background: 'oklch(0.8 0.12 160 / 0.12)',
						boxShadow:
							'0 0 40px -8px oklch(0.8 0.12 160 / 0.5), inset 0 1px 0 oklch(1 0 0 / 0.08)',
						border: '1px solid oklch(0.8 0.12 160 / 0.25)',
					}}
				>
					🏆
				</div>

				{state.winner.length > 0 && (
					<div className="flex flex-col items-center gap-4">
						{isTie ? (
							<>
								<div className="grid grid-cols-2 gap-3">
									{state.winner.map((movie) => (
										<div key={movie.id} className="flex flex-col items-center gap-2">
											{movie.posterPath ? (
												<img
													src={posterUrl(movie.posterPath, 'w92')}
													alt={movie.title}
													className="h-32 w-20 rounded-lg object-cover shadow-lg"
													style={{ boxShadow: '0 0 30px -8px oklch(0.8 0.12 160 / 0.4)' }}
												/>
											) : (
												<div
													className="flex items-center justify-center rounded-lg text-2xl"
													style={{ width: '80px', height: '128px', background: 'oklch(1 0 0 / 6%)' }}
												>
													🎬
												</div>
											)}
											<div className="text-center">
												<h3 className="text-sm font-semibold leading-tight line-clamp-2">{movie.title}</h3>
												{movie.year && (
													<p className="text-xs text-muted-foreground">{movie.year}</p>
												)}
											</div>
										</div>
									))}
								</div>
								<div>
									<p
										className="mb-1 text-[11px] font-semibold uppercase tracking-[0.2em]"
										style={{ color: 'oklch(0.8 0.12 160)' }}
									>
										It's a tie!
									</p>
									<p className="text-sm text-muted-foreground">
										The votes were split between these picks
									</p>
								</div>
							</>
						) : (
							<>
								{state.winner[0].posterPath && (
									<img
										src={posterUrl(state.winner[0].posterPath, 'w185')}
										alt={state.winner[0].title}
										className="w-28 rounded-xl shadow-2xl"
										style={{ boxShadow: '0 0 40px -10px oklch(0.8 0.12 160 / 0.4)' }}
									/>
								)}
								<div>
									<p
										className="mb-1 text-[11px] font-semibold uppercase tracking-[0.2em]"
										style={{ color: 'oklch(0.8 0.12 160)' }}
									>
										Tonight's pick
									</p>
									<h2
										className="text-3xl font-bold tracking-tight"
										style={{ letterSpacing: '-0.025em' }}
									>
										{state.winner[0].title}
									</h2>
									<p className="mt-1 text-xs text-muted-foreground">
										Decided by {VOTING_METHODS[votingMethod].name}
									</p>
									{state.winner[0].year && (
										<p className="mt-1 text-sm text-muted-foreground">{state.winner[0].year}</p>
									)}
								</div>
							</>
						)}
					</div>
				)}

				{state.winner.length === 0 && (
					<div>
						<h2 className="text-2xl font-bold">No winner</h2>
						<p className="mt-1 text-sm text-muted-foreground">
							{Object.keys(state.ballots).length > 0
								? 'The vote ended in a tie.'
								: 'Not enough ballots to determine a winner.'}
						</p>
					</div>
				)}

{state.movies.length > 0 && votingMethod === 'irv' && state.rounds && state.rounds.length > 0 && (
					<div className="w-full max-w-sm rounded-xl p-4" style={{ background: 'oklch(1 0 0 / 0.04)', border: '1px solid oklch(1 0 0 / 0.08)' }}>
						<IrvResults movies={state.movies} rounds={state.rounds} hasWinner={state.winner.length > 0} />
					</div>
				)}
				{state.movies.length > 0 && votingMethod !== 'irv' && (
					<div className="w-full max-w-sm rounded-xl p-4" style={{ background: 'oklch(1 0 0 / 0.04)', border: '1px solid oklch(1 0 0 / 0.08)' }}>
						<VoteChart
							movies={state.movies}
							tally={state.finalTally}
							eliminatedVotes={state.eliminatedVotes}
							label={`${VOTING_METHODS[votingMethod].name} results`}
							unit={SCORE_UNITS[votingMethod]}
							note={SCORE_NOTES[votingMethod]}
						/>
					</div>
				)}

				{state.ballots[selfId] && state.ballots[selfId].length > 0 && (
					<div
						className="mt-4 w-full max-w-sm rounded-xl p-4 text-left"
						style={{ background: 'oklch(1 0 0 / 0.04)', border: '1px solid oklch(1 0 0 / 0.08)' }}
					>
						<p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
							Your vote
						</p>
						<ol className="space-y-1">
							{state.ballots[selfId].map((id, i) => {
								const movie = state.movies.find((m) => m.id === id);
								if (!movie) return null;
								return (
									<li key={id} className="flex items-baseline gap-2 text-sm">
										<span className="w-4 flex-shrink-0 text-right text-xs text-muted-foreground">
											{i + 1}.
										</span>
										<span className="min-w-0 truncate">{movie.title}</span>
									</li>
								);
							})}
						</ol>
					</div>
				)}

				{amHost && (
					<button
						className="mt-2 w-full max-w-sm rounded-xl py-3 text-sm font-medium transition-colors"
						style={{ background: 'oklch(1 0 0 / 0.07)', color: 'oklch(0.8 0.12 160)', border: '1px solid oklch(0.8 0.12 160 / 0.3)' }}
						onClick={() => setTitleEditOpen(true)}
					>
						Extend the deadline &amp; reopen voting
					</button>
				)}

				{settingsModal}
			</div>
		);
	}

	const canRank = state.movies.length >= 1 && !hasVoted;
	const unranked = state.movies.filter((m) => !ranking.includes(m.id));

	// Hold the page until Firestore has delivered the poll, so a reload never
	// flashes an empty poll ("You're the only one here", no movies).
	if (loading || loadError) {
		return <PollLoading failed={!!loadError} />;
	}

	return (
		<div className="mx-auto flex min-h-svh w-full max-w-lg flex-col">
			{/* Header */}
			<header
				className="sticky top-0 z-10 flex items-center justify-between px-5 py-4"
				style={{
					background: 'oklch(0.115 0.016 265 / 0.85)',
					backdropFilter: 'blur(16px)',
					borderBottom: '1px solid oklch(1 0 0 / 7%)',
				}}
			>
				<div className="min-w-0">
					<p className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
						{state.settings?.title ? (
							<span className="truncate">{state.settings.title}</span>
						) : (
							<span className="flex min-w-0 items-center gap-1.5">
								<img
									src={`${import.meta.env.BASE_URL}logo-maskable.svg`}
									alt=""
									className="h-5 w-5 flex-shrink-0 rounded"
								/>
								<span className="truncate">Movie Poll</span>
							</span>
						)}
						{amHost && (
							<button
								className="flex-shrink-0 rounded p-0.5 opacity-50 transition-opacity hover:opacity-100"
								onClick={() => setTitleEditOpen(true)}
								title="Poll settings"
								aria-label="Poll settings"
							>
								<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5">
									<path d="M13.586 3.586a2 2 0 1 1 2.828 2.828l-8.5 8.5a2 2 0 0 1-.878.513l-3 1a.5.5 0 0 1-.622-.622l1-3a2 2 0 0 1 .513-.878l8.5-8.5Z" />
								</svg>
							</button>
						)}
					</p>
					<p className="truncate text-sm text-foreground/90">
						Hello, <button
							className="font-bold underline-offset-2 hover:underline transition-all"
							style={{ color: 'oklch(0.8 0.12 160)' }}
							onClick={() => setNameEditOpen(true)}
						>{currentUserName}</button>{amHost && <span className="ml-1">👑</span>}
					</p>
				</div>
<button
					className="flex items-center gap-1.5 rounded-full pl-3 pr-2 py-1 font-mono text-xs font-semibold tracking-[0.18em] transition-colors"
					style={{
						background: 'oklch(0.8 0.12 160 / 0.12)',
						color: 'oklch(0.8 0.12 160)',
						border: '1px solid oklch(0.8 0.12 160 / 0.25)',
					}}
					onClick={() => setShareOpen(true)}
				>
					{pollCode}
					<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5 opacity-70">
						<path d="M13 4.5a2.5 2.5 0 1 1 .702 1.737L6.97 9.604a2.518 2.518 0 0 1 0 .792l6.733 3.367a2.5 2.5 0 1 1-.671 1.341l-6.733-3.367a2.5 2.5 0 1 1 0-3.475l6.733-3.366A2.52 2.52 0 0 1 13 4.5Z" />
					</svg>
				</button>
			</header>

			{/* Status banner — also the button that opens the people sheet */}
			<div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 px-5 pt-4 ${deadlineAt !== null ? 'justify-between' : 'justify-center'}`}>
				<button
					className="flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-semibold text-center transition-transform hover:scale-[1.03] active:scale-[0.98]"
					style={{
						background: 'oklch(0.8 0.12 160 / 0.12)',
						color: 'oklch(0.8 0.12 160)',
						border: '1px solid oklch(0.8 0.12 160 / 0.25)',
					}}
					onClick={() => setPeopleOpen(true)}
					title="View people in this poll"
					aria-haspopup="dialog"
				>
					<Users className="h-3.5 w-3.5" />
					{statusText}
				</button>
			{deadlineAt !== null && (
				<div className="relative">
					<button
						className="flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-semibold transition-colors"
						style={
							deadlineAt - now <= 0
								? { background: 'oklch(0.75 0.15 25 / 0.15)', color: 'oklch(0.8 0.15 30)', border: '1px solid oklch(0.75 0.15 25 / 0.35)' }
								: { background: 'oklch(1 0 0 / 0.06)', color: 'oklch(1 0 0 / 0.65)', border: '1px solid oklch(1 0 0 / 0.1)' }
						}
						onClick={() => setDeadlineInfoOpen((v) => !v)}
						title="Voting deadline"
						aria-expanded={deadlineInfoOpen}
					>
						<Clock className="h-3.5 w-3.5" aria-hidden="true" />
						{deadlineAt - now <= 0 ? 'Closed' : formatCountdown(deadlineAt - now)}
					</button>
					{deadlineInfoOpen && (
						<>
							<div className="fixed inset-0 z-10" onClick={() => setDeadlineInfoOpen(false)} />
							<div
								className="absolute right-0 top-full z-20 mt-1.5 w-52 rounded-xl p-3 text-left shadow-2xl"
								style={{ background: 'var(--popover)', border: '1px solid oklch(1 0 0 / 0.12)' }}
								role="dialog"
							>
								<p className="text-xs font-medium leading-snug">
									{deadlineAt - now <= 0
										? `Voting closed ${formatExactDeadline(deadlineAt)}`
										: `Voting closes ${formatExactDeadline(deadlineAt)}`}
								</p>
								{deadlineAt - now <= 0 && amHost && (
									<button
										className="mt-2 w-full rounded-lg py-1.5 text-xs font-semibold"
										style={{ background: 'oklch(0.8 0.12 160)', color: 'oklch(0.17 0.03 160)' }}
										onClick={() => { setDeadlineInfoOpen(false); setTitleEditOpen(true); }}
									>
										Extend deadline
									</button>
								)}
							</div>
						</>
					)}
				</div>
			)}
			</div>

			<main className="flex flex-1 flex-col gap-4 px-5 py-5">
				{/* Instructions — prominent phase guidance at the top of the page */}
				<section
					className="glass-card p-4"
					style={{
						border: '1px solid oklch(0.8 0.12 160 / 0.4)',
						background: 'oklch(0.8 0.12 160 / 0.09)',
					}}
				>
					<p className="text-center text-sm font-medium leading-relaxed">
						{state.phase === 'nominations'
							? '🎥 Nominate the movies you’d like to watch. Once everyone’s picks are in, the host will start the vote.'
							: '🗳️ Rank all the movies in order of preference — most wanted at the top — then submit your ballot.'}
					</p>
				</section>

				{/* Nominate — only during nominations phase, only until user has reached max nominations */}
				{state.phase === 'nominations' && canNominate && (
					<section className="glass-card p-5 relative z-[1]">
						<p className="mb-3 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
							Nominate{maxNominationsPerUser > 1 ? ` (${userNominationCount + 1}/${maxNominationsPerUser})` : ''}
						</p>
						<MovieSearch onSelect={setPendingNomination} />
					</section>
				)}

				{/* Rankings section */}
				{(canRank || hasVoted) && (
					<section
						className="glass-card p-5 transition-colors"
						style={{
							borderColor: canRank && draggedId && !ranking.includes(draggedId) ? 'oklch(0.8 0.12 160 / 0.4)' : undefined,
							background: canRank && draggedId && !ranking.includes(draggedId) ? 'oklch(0.8 0.12 160 / 0.06)' : undefined,
						}}
						onDragOver={canRank ? handleRankingSectionDragOver : undefined}
						onDragLeave={canRank ? handleRankingSectionDragLeave : undefined}
						onDrop={canRank ? handleRankingSectionDrop : undefined}
					>
						<div className="mb-3 flex items-center justify-between">
							<p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
								Your ranking
							</p>
							{hasVoted ? (
								<span className="text-[10px] font-medium" style={{ color: 'oklch(0.8 0.12 160)' }}>✓ Submitted</span>
							) : ranking.length > 0 && (
								<p className="text-[10px] text-muted-foreground/50">{ranking.length} of {state.movies.length}</p>
							)}
						</div>

						{(() => {
							const displayRanking = ranking.filter((id) => id !== draggedId);
							const previewRanking = draggedId
								? insertBeforeId !== null
									? (() => { const idx = displayRanking.indexOf(insertBeforeId); return idx === -1 ? [...displayRanking, draggedId] : [...displayRanking.slice(0, idx), draggedId, ...displayRanking.slice(idx)]; })()
									: [...displayRanking, draggedId]
								: ranking;
							const rankMap = new Map(previewRanking.map((id, i) => [id, i + 1]));
							const dropSlot = (key: string) => (
								<li
									key={key}
									className="pointer-events-none rounded-xl border-2 border-dashed min-h-[100px] transition-all"
									style={{ borderColor: 'oklch(0.8 0.12 160 / 0.5)', background: 'oklch(0.8 0.12 160 / 0.04)' }}
								/>
							);
							if (displayRanking.length === 0 && !rankingDragActive) return (
								<div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
									<p className="text-2xl opacity-30">↑</p>
									<p className="text-sm text-muted-foreground/50">Drag nominations here to rank them</p>
								</div>
							);
							return (
								<ul className="space-y-2">
									{displayRanking.flatMap((id) => {
										const movie = state.movies.find((m) => m.id === id)!;
										if (!movie) return [];
										return [
											...(draggedId && insertBeforeId === id ? [dropSlot(`slot-before-${id}`)] : []),
											<li
												key={id}
												className="relative flex items-center gap-3 rounded-xl p-3 min-h-[100px] transition-all overflow-hidden"
												style={{
													background: 'oklch(0.8 0.12 160 / 0.08)',
													cursor: canRank ? 'grab' : 'default',
												}}
												draggable={canRank}
												onDragStart={canRank ? (e) => handleDragStart(e, id) : undefined}
												onDragOver={canRank ? (e) => handleRankingItemDragOver(e, id) : undefined}
												onDragEnd={canRank ? resetDrag : undefined}
											>
												<RankBanner rank={rankMap.get(id) ?? 1} />
												{canRank ? (
													<div className="flex flex-shrink-0 flex-col items-center justify-center gap-0.5">
														<button
															className="rounded p-0.5 opacity-50 transition-opacity hover:opacity-100 disabled:opacity-15"
															onClick={(e) => { e.stopPropagation(); moveInRanking(id, -1); }}
															disabled={ranking.indexOf(id) <= 0}
															title="Move up"
															aria-label="Move up"
														>
															<ChevronUp className="h-4 w-4" />
														</button>
														<span className="flex h-5 w-5 items-center justify-center text-xs font-bold opacity-40 select-none">☰</span>
														<button
															className="rounded p-0.5 opacity-50 transition-opacity hover:opacity-100 disabled:opacity-15"
															onClick={(e) => { e.stopPropagation(); moveInRanking(id, 1); }}
															disabled={ranking.indexOf(id) === -1 || ranking.indexOf(id) >= ranking.length - 1}
															title="Move down"
															aria-label="Move down"
														>
															<ChevronDown className="h-4 w-4" />
														</button>
													</div>
												) : (
													<span className="flex h-5 w-5 flex-shrink-0 items-center justify-center text-xs font-bold opacity-40 select-none">☰</span>
												)}
												<Poster movie={movie} size="sm" />
												<div className="min-w-0 flex-1">
													<p className="line-clamp-2 text-sm font-medium leading-tight pr-5">{movie.title}</p>
													<div className="mt-1 flex items-center gap-1.5">
														{movie.year && <span className="text-xs text-muted-foreground">{movie.year}</span>}
														{movie.rating && (
															<span className="text-xs" style={{ color: 'oklch(0.8 0.12 160)' }}>
																★ {Math.round(movie.rating * 10) / 10}
															</span>
														)}
													</div>
													{movie.genreIds && movie.genreIds.length > 0 && (
														<GenreTagsSm genreIds={movie.genreIds} />
													)}
												</div>
												<div className="flex flex-shrink-0 flex-col items-end justify-end h-full">
													<button
														className="text-lg leading-none"
														onClick={(e) => { e.stopPropagation(); setSelectedMovie(movie); }}
														title="Movie details"
													>ⓘ</button>
													<p className="text-[10px] text-muted-foreground text-right mt-1">
														{nominatorNames(movie.nominatedBy, state.peers)}
													</p>
												</div>
												{canRank && (
													<button
														className="absolute top-1.5 right-1.5 rounded-lg p-1.5 opacity-40 hover:opacity-90 transition-opacity text-base leading-none"
														onClick={(e) => { e.stopPropagation(); removeFromRanking(id); }}
														title="Remove from ranking"
													>✕</button>
												)}
											</li>,
										];
									})}
									{draggedId && insertBeforeId === null && dropSlot('slot-end')}
								</ul>
							);
						})()}

						{state.phase === 'nominations' && !hasVoted && ranking.length > 0 && (
							<p className="mt-4 text-center text-sm text-muted-foreground/60">
								Voting hasn’t started yet — the host will open it once nominations are in.
							</p>
						)}
						{state.phase === 'voting' && !hasVoted && isBallotComplete(ranking, state.movies) && (
							<Button
								className="mt-4 w-full rounded-xl font-semibold glow-amber transition-all hover:scale-[1.01] active:scale-[0.98]"
								onClick={() => submitBallot(pruneRanking(ranking, state.movies))}
							>
								Submit ballot
							</Button>
						)}
						{hasVoted && (
							<div
								className="mt-4 rounded-xl p-3 text-center text-sm font-medium"
								style={{
									background: 'oklch(0.8 0.12 160 / 0.07)',
									border: '1px solid oklch(0.8 0.12 160 / 0.18)',
									color: 'oklch(0.8 0.12 160)',
								}}
							>
								✓ Ballot submitted — waiting for everyone else
							</div>
						)}
					</section>
				)}

				{/* Nominations */}
				{state.movies.length > 0 && !hasVoted && (
					<section
						className="glass-card p-5 transition-colors"
						style={{
							borderColor: nominationDragOver && draggedId && ranking.includes(draggedId) ? 'oklch(0.56 0.022 270 / 0.35)' : undefined,
							background: nominationDragOver && draggedId && ranking.includes(draggedId) ? 'oklch(1 0 0 / 7%)' : undefined,
						}}
						onDragOver={handleNominationSectionDragOver}
						onDragLeave={handleNominationSectionDragLeave}
						onDrop={handleNominationSectionDrop}
					>
						<p className="mb-3 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
							Nominated — {state.movies.length}
							{canRank && unranked.length < state.movies.length && (
								<span className="ml-2 font-normal opacity-50">· {unranked.length} remaining</span>
							)}
						</p>
						<ul className="space-y-2">
							{unranked.filter((m) => m.id !== draggedId).map((movie) => (
								<li
									key={movie.id}
									className="flex items-center gap-3 rounded-xl p-3 transition-all min-h-[100px]"
									style={{
										background: 'oklch(0.8 0.12 160 / 0.08)',
										opacity: draggedId === movie.id ? 0 : 1,
										cursor: canRank ? 'grab' : 'default',
									}}
									draggable={canRank}
									onClick={canRank ? () => addToRanking(movie.id) : undefined}
									onDragStart={canRank ? (e) => handleDragStart(e, movie.id) : undefined}
									onDragEnd={canRank ? resetDrag : undefined}
								>
									<span className="flex h-5 w-5 flex-shrink-0 items-center justify-center text-xs font-bold opacity-40 select-none">☰</span>
									<Poster movie={movie} size="sm" />
									<div className="min-w-0 flex-1">
										<p className="line-clamp-2 text-sm font-medium leading-tight">{movie.title}</p>
										<div className="mt-1 flex items-center gap-1.5">
											{movie.year && (
												<span className="text-xs text-muted-foreground">{movie.year}</span>
											)}
											{movie.rating && (
												<span className="text-xs" style={{ color: 'oklch(0.8 0.12 160)' }}>
													★ {Math.round(movie.rating * 10) / 10}
												</span>
											)}
										</div>
										{movie.genreIds && movie.genreIds.length > 0 && (
											<GenreTagsSm genreIds={movie.genreIds} />
										)}
									</div>
									<div className="flex flex-shrink-0 flex-col items-end justify-between h-full">
										<button
											className="text-lg leading-none"
											onClick={(e) => { e.stopPropagation(); setSelectedMovie(movie); }}
											title="Movie details"
										>
											ⓘ
										</button>
										<p className="text-[10px] text-muted-foreground text-right">
											{nominatorNames(movie.nominatedBy, state.peers)}
										</p>
									</div>
								</li>
							))}
						</ul>
					</section>
				)}


			</main>

			{/* Footer */}
			<footer className="px-5 pb-8 pt-2">

				{amHost && state.phase === 'nominations' && (
					deadlineAt !== null && deadlineAt - now <= 0 ? (
						<Button
							className="w-full rounded-xl font-semibold glow-amber transition-all hover:scale-[1.01] active:scale-[0.98]"
							onClick={() => setTitleEditOpen(true)}
						>
							Extend the deadline to start voting →
						</Button>
					) : (
						<Button
							className="w-full rounded-xl font-semibold glow-amber transition-all hover:scale-[1.01] active:scale-[0.98]"
							onClick={() => setConfirmPhase(true)}
						>
							Start voting →
						</Button>
					)
				)}
				{amHost && state.phase === 'voting' && (
					<Button
						variant="destructive"
						className="w-full rounded-xl font-medium opacity-60 transition-opacity hover:opacity-100"
						onClick={() => setConfirmPhase(true)}
					>
						End voting &amp; reveal results
					</Button>
				)}
			</footer>

			<MovieDetailsModal
				movie={pendingNomination ? ({ ...pendingNomination, nominatedBy: [selfId] } as Movie) : selectedMovie}
				onClose={() => {
					if (pendingNomination) setPendingNomination(null);
					else setSelectedMovie(null);
				}}
				peerName={pendingNomination ? undefined : (selectedMovie ? nominatorNames(selectedMovie.nominatedBy, state.peers) : undefined)}
				onNominate={pendingNomination ? () => {
					nominateMovie(pendingNomination);
					setPendingNomination(null);
				} : undefined}
				userNominationCount={pendingNomination ? userNominationCount : undefined}
				maxNominationsPerUser={pendingNomination ? maxNominationsPerUser : undefined}
			/>

			{confirmPhase && (state.phase === 'nominations' || state.phase === 'voting') && (
				<PhaseConfirmModal
					phase={state.phase}
					nominationCount={uniqueNominators}
					ballotCount={ballotCount}
					peerCount={peerCount}
					onConfirm={() => { advancePhase(); setConfirmPhase(false); }}
					onCancel={() => setConfirmPhase(false)}
				/>
			)}

			{shareOpen && (
				<ShareModal
					pollCode={pollCode}
					onClose={() => setShareOpen(false)}
				/>
			)}

			{peopleOpen && (
				<PeopleSheet
					peers={state.peers}
					hostId={state.hostId}
					selfId={selfId}
					isHost={amHost}
					phase={state.phase}
					movies={state.movies}
					ballots={state.ballots}
					confirmRevoke={confirmRevoke}
					onConfirmRevoke={setConfirmRevoke}
					onRevoke={revokePeer}
					onClose={() => { setPeopleOpen(false); setConfirmRevoke(null); }}
				/>
			)}

			{settingsModal}

			{nameEditOpen && (
				<NameEditModal
					current={currentUserName}
					onSave={(name) => {
						saveDisplayName(name);
						setLocalDisplayName(name);
						setNameEditOpen(false);
						// Global rename: update the shared participant record in every
						// poll this device knows, so everyone sees the new name. The
						// current poll is also covered by usePoll's rename effect.
						if (selfId) void renameEverywhere(selfId, name);
					}}
					onCancel={() => setNameEditOpen(false)}
				/>
			)}

		</div>
	);
		}
