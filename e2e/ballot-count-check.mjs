// Reproduces the "Submit ballot appears with the wrong number of votes" bug
// and verifies the fix, against local Firebase emulators. No real polls.
//
// Scenario (matches production poll GNJ4TA, 2026-11-28): 4 nominations. A
// nomination present when the user pre-ranked was later replaced (fresh
// random id), leaving a phantom id in the persisted ranking. The length-only
// Submit gate then counted the phantom and enabled Submit with one real
// movie unranked, and the phantom id was submitted in the ballot.
//
// Usage: node e2e/ballot-count-check.mjs <bug|fixed>
//   bug   - run against the pre-fix code; PASS means the bug reproduces.
//   fixed - run against the fixed code; PASS means the gate holds and the
//           submitted ballot contains exactly the 4 real movie ids.
import { chromium } from 'playwright-core';
const BASE = 'http://localhost:5173';
const PROJECT = 'movie-poll-6ee55';
const REST = `http://127.0.0.1:8180/v1/projects/${PROJECT}/databases/(default)/documents`;
const MODE = process.argv[2] ?? 'fixed';
let failures = 0;
const check = (ok, label) => { console.log((ok ? 'PASS' : 'FAIL') + ': ' + label); if (!ok) failures++; };

const mv = (id, tmdbId, title) => ({ mapValue: { fields: { id: { stringValue: id }, title: { stringValue: title }, tmdbId: { integerValue: String(tmdbId) } } } });
async function putDoc(path, fields) {
	const res = await fetch(`${REST}/${path}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields }) });
	if (!res.ok) throw new Error(`PUT ${path}: ${res.status} ${await res.text()}`);
}
const addParticipant = (code, uid, name) => putDoc(`polls/${code}/participants/${uid}`, { name: { stringValue: name }, joinedAt: { integerValue: String(Date.now()) } });
const setNomination = (code, uid, movies) => putDoc(`polls/${code}/nominations/${uid}`, { movies: { arrayValue: { values: movies } } });

// Clean slate.
await fetch(`http://127.0.0.1:8180/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const viewport = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };

// Context 1: Alice creates the poll through the real UI.
const ctx1 = await browser.newContext(viewport);
const page = await ctx1.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 200)));
await page.goto(BASE);
await page.getByPlaceholder('Your name').waitFor({ timeout: 20000 });
await page.getByPlaceholder('Your name').fill('Alice');
await page.getByRole('button', { name: 'Continue without an account' }).click();
await page.getByRole('button', { name: 'Create poll' }).waitFor({ timeout: 20000 });
await page.getByRole('button', { name: 'Create poll' }).click();
await page.waitForURL(/#\/[A-Z0-9]{6}/, { timeout: 15000 });
const code = page.url().match(/#\/([A-Z0-9]{6})/)[1];
console.log('poll:', code);
const KEY = `movie-poll.ranking.${code}`;

// Three other participants nominate; Dana's first nomination stands in for
// the movie the voter pre-ranked before it was replaced.
await addParticipant(code, 'u-bob', 'Bob');
await addParticipant(code, 'u-carol', 'Carol');
await addParticipant(code, 'u-dana', 'Dana');
await setNomination(code, 'u-bob', [mv('id-alpha', 111, 'Alpha Movie')]);
await setNomination(code, 'u-carol', [mv('id-bravo', 222, 'Bravo Movie')]);
await setNomination(code, 'u-dana', [mv('id-charlie', 333, 'Charlie Movie')]);
await page.getByText('Charlie Movie').first().waitFor({ timeout: 20000 });

// Dana replaces her nomination (new random id) and Eve adds a fourth.
await setNomination(code, 'u-dana', [mv('id-charlie2', 444, 'Charlie Replacement')]);
await addParticipant(code, 'u-eve', 'Eve');
await setNomination(code, 'u-eve', [mv('id-delta', 555, 'Delta Movie')]);
await page.getByText('Delta Movie').first().waitFor({ timeout: 20000 });

// Host opens voting (owner bypass; the gate under test is the voter's client).
const phaseRes = await fetch(`${REST}/polls/${code}?updateMask.fieldPaths=phase`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: { phase: { stringValue: 'voting' } } }) });
if (!phaseRes.ok) throw new Error(`phase advance: ${phaseRes.status}`);

// A voter whose browser persisted a ranking of 3 real movies plus the phantom
// (exactly the production situation) opens the poll cold.
async function openVoter(name, rankedIds) {
	const ctx = await browser.newContext(viewport);
	if (rankedIds) await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(rankedIds)]);
	const p = await ctx.newPage();
	p.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 200)));
	p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE:', m.text().slice(0, 200)); });
	await p.goto(`${BASE}/#/${code}`);
	await p.getByPlaceholder('Your name').waitFor({ timeout: 20000 });
	await p.getByPlaceholder('Your name').fill(name);
	await p.getByRole('button', { name: 'Continue without an account' }).click();
	await p.getByText('Delta Movie').first().waitFor({ timeout: 25000 });
	return p;
}

const voter = await openVoter('Voter', ['id-alpha', 'id-bravo', 'id-charlie', 'id-delta']);
await voter.waitForTimeout(1500);
const submitVisible = await voter.getByRole('button', { name: 'Submit ballot' }).isVisible().catch(() => false);
const counter = await voter.getByText(/\d of \d/).first().textContent().catch(() => '?');
console.log('counter:', counter, '| submit visible:', submitVisible);

async function submittedBallots() {
	// The app shows "Ballot submitted" on the optimistic local snapshot, so
	// poll the server until the write has actually committed.
	for (let i = 0; i < 20; i++) {
		const res = await fetch(`${REST}/polls/${code}/ballots`, { headers: { Authorization: 'Bearer owner' } });
		const docs = (await res.json()).documents ?? [];
		if (docs.length) return docs.map((d) => d.fields.ranking.arrayValue.values.map((v) => v.stringValue));
		await new Promise((r) => setTimeout(r, 500));
	}
	return [];
}

if (MODE === 'bug') {
	check(submitVisible, 'BUG REPRODUCED: Submit enabled with only 3 of 4 real movies ranked');
	if (submitVisible) {
		await voter.getByRole('button', { name: 'Submit ballot' }).click();
		await voter.getByText(/Ballot submitted/).waitFor({ timeout: 20000 });
		const ballots = await submittedBallots();
		console.log('submitted ballot:', ballots[0]);
		check(ballots[0]?.includes('id-charlie'), 'BUG REPRODUCED: phantom id submitted in the ballot');
	}
	await voter.screenshot({ path: 'e2e/shots-ballot/bug-submit-enabled.png' });
} else {
	check(!submitVisible, 'Submit stays hidden while a real movie is unranked (phantom ignored)');
	check(counter?.trim() === '3 of 4', `counter shows 3 of 4, got "${counter?.trim()}"`);
	const kept = await voter.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY);
	check(Array.isArray(kept) && kept.length === 3 && !kept.includes('id-charlie'), `persisted ranking pruned to ${JSON.stringify(kept)}`);
	await voter.screenshot({ path: 'e2e/shots-ballot/fixed-submit-blocked.png' });

	// A voter whose ranking covers all four real movies can submit, and the
	// ballot holds exactly the four real ids.
	const voter2 = await openVoter('VoterTwo', ['id-alpha', 'id-bravo', 'id-charlie2', 'id-delta']);
	await voter2.getByRole('button', { name: 'Submit ballot' }).waitFor({ timeout: 20000 });
	await voter2.getByRole('button', { name: 'Submit ballot' }).click();
	await voter2.getByText(/Ballot submitted/).waitFor({ timeout: 20000 });
	const ballots = await submittedBallots();
	console.log('submitted ballot:', ballots[0]);
	check(JSON.stringify(ballots[0]) === JSON.stringify(['id-alpha', 'id-bravo', 'id-charlie2', 'id-delta']), 'submitted ballot holds exactly the 4 real movie ids');
	await voter2.screenshot({ path: 'e2e/shots-ballot/fixed-submitted.png' });
}

await browser.close();
console.log(failures ? `${failures} FAILURES` : 'ALL PASS');
process.exit(failures ? 1 : 0);
