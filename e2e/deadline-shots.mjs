/**
 * Screenshot capture for the custom-deadline feature, against the local
 * Firebase emulators. Requires auth (9199) + firestore (8180) emulators and
 * vite dev on :5173 with VITE_USE_FIREBASE_EMULATOR=1.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const BASE = 'http://localhost:5173';
const SHOTS = new URL('./shots-deadline/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const PROJECT = 'movie-poll-6ee55';

const browser = await chromium.launch({
	executablePath: '/usr/bin/google-chrome',
	args: ['--no-sandbox', '--font-render-hinting=none'],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.error('pageerror:', e.message));
const shot = async (name) => {
	const path = `${SHOTS}${name}.png`;
	await page.screenshot({ path });
	console.log('shot:', name);
};
const dtLocal = (ms) => {
	const d = new Date(ms);
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Host signs in anonymously (account-choice gate) and lands on home.
await page.goto(BASE);
await page.getByPlaceholder('Your name').waitFor({ timeout: 20000 });
await page.getByPlaceholder('Your name').fill('Alice');
await page.getByRole('button', { name: 'Continue without an account' }).click();
await page.getByRole('button', { name: 'Create poll' }).waitFor({ timeout: 20000 });
await page.waitForTimeout(500);

// Open poll settings and pick a custom date & time deadline.
await page.getByRole('button', { name: /Customize poll/ }).click();
await page.locator('select#deadline').selectOption('custom');
await page.locator('input#deadlineCustom').fill(dtLocal(Date.now() + 2 * 86400000 + 3600000));
await page.waitForTimeout(400);
await shot('01-create-custom-deadline');
await page.getByRole('button', { name: 'Done' }).click();

// Create the poll.
await page.getByRole('button', { name: 'Create poll' }).click();
await page.waitForURL(/#\/[A-Z0-9]{6}/, { timeout: 15000 });
const code = page.url().match(/#\/([A-Z0-9]{6})/)[1];
console.log('poll code:', code);
await page.getByText(/1 joined|only one here/i).first().waitFor({ timeout: 20000 });
// Close the auto-opened invite sheet.
const closeBtn = page.getByRole('button', { name: '✕' }).first();
if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click();
await page.waitForTimeout(600);
await shot('02-header-countdown');

// Tap the countdown pill for the exact deadline popover.
await page.getByTitle('Voting deadline').click();
await page.waitForTimeout(400);
await shot('03-countdown-popover');
// Close the popover via its backdrop.
await page.locator('div.fixed.inset-0').click({ force: true });
await page.waitForTimeout(300);

// Host opens poll settings: editable deadline.
await page.getByRole('button', { name: 'Poll settings' }).click();
await page.waitForTimeout(400);
await shot('04-edit-deadline');
// Choose a preset extension (does not save yet in the shot) then cancel.
await page.locator('select#editPollDeadline').selectOption('1440');
await page.waitForTimeout(300);
await shot('05-edit-deadline-preset');
await page.getByRole('button', { name: 'Cancel' }).click();

// Force the deadline into the past via the emulator (owner bypasses rules).
await fetch(
	`http://127.0.0.1:8180/v1/projects/${PROJECT}/databases/(default)/documents/polls/${code}?updateMask.fieldPaths=settings.deadlineAt`,
	{
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
		body: JSON.stringify({ fields: { settings: { mapValue: { fields: { deadlineAt: { integerValue: String(Date.now() - 60000) } } } } } }),
	},
);

// Guest view: deadline passed but host has not closed yet -> "Closed" pill.
const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const guest = await guestCtx.newPage();
await guest.goto(`${BASE}/#/${code}`);
const guestName = guest.getByPlaceholder('Your name');
await guestName.waitFor({ timeout: 20000 });
await guestName.fill('Bob');
const joinBtn = guest.getByRole('button', { name: /Join poll|Continue without an account/ });
await joinBtn.click();
await guest.waitForTimeout(2500);
await guest.getByTitle('Voting deadline').click();
await guest.waitForTimeout(400);
await guest.screenshot({ path: `${SHOTS}06-guest-closed.png` });
console.log('shot: 06-guest-closed');

// Host reloads: deadline passed (poll still in nominations) -> Closed pill,
// popover offers Extend deadline.
await page.reload();
await page.getByText('Closed').waitFor({ timeout: 30000 });
await page.waitForTimeout(600);
await shot('07-host-closed');
await page.getByTitle('Voting deadline').click();
await page.waitForTimeout(400);
await shot('08-host-extend-popover');
await page.getByRole('button', { name: 'Extend deadline' }).click();
await page.waitForTimeout(400);
await shot('09-extend-modal');
// Extend by a day and save; the countdown pill should return.
await page.locator('select#editPollDeadline').selectOption('1440');
await page.getByRole('button', { name: 'Save' }).click();
await page.waitForTimeout(1500);
await shot('10-extended-countdown');

// Desktop: opaque popover over page content.
await page.setViewportSize({ width: 1280, height: 800 });
await page.getByTitle('Voting deadline').click();
await page.waitForTimeout(400);
await shot('11-desktop-popover');
await page.locator('div.fixed.inset-0').click({ force: true });
await page.waitForTimeout(300);

// Narrow 320px: a long participant count must wrap, not collide with the pill.
await page.setViewportSize({ width: 320, height: 600 });
await page.evaluate(() => {
	const btn = document.querySelector('[title="View people in this poll"]');
	if (btn && btn.lastChild) btn.lastChild.textContent = '128 joined · 64 nominated';
});
await page.waitForTimeout(300);
await shot('12-narrow-320');

await browser.close();
console.log('DONE');
