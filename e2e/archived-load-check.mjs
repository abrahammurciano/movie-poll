import { chromium } from 'playwright-core';
const BASE = 'http://localhost:5173';
const PROJECT = 'movie-poll-6ee55';
let failures = 0;
const check = (ok, label) => { console.log((ok ? 'PASS' : 'FAIL') + ': ' + label); if (!ok) failures++; };

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 200)));

async function createPoll() {
	await page.goto(BASE);
	await page.getByRole('button', { name: 'Create poll' }).waitFor({ timeout: 20000 });
	await page.getByRole('button', { name: 'Create poll' }).click();
	await page.waitForURL(/#\/[A-Z0-9]{6}/, { timeout: 15000 });
	const code = page.url().match(/#\/([A-Z0-9]{6})/)[1];
	await page.getByText(/1 joined|only one here/i).first().waitFor({ timeout: 20000 });
	return code;
}

// Sign in once.
await page.goto(BASE);
await page.getByPlaceholder('Your name').waitFor({ timeout: 20000 });
await page.getByPlaceholder('Your name').fill('Alice');
await page.getByRole('button', { name: 'Continue without an account' }).click();
await page.getByRole('button', { name: 'Create poll' }).waitFor({ timeout: 20000 });

const codeA = await createPoll();
const codeB = await (async () => { await page.goto(BASE + '/#'); await page.waitForTimeout(4000); return createPoll(); })();
console.log('polls:', codeA, codeB);

// Force poll B's deadline into the past (emulator owner bypass).
await fetch(`http://127.0.0.1:8180/v1/projects/${PROJECT}/databases/(default)/documents/polls/${codeB}?updateMask.fieldPaths=settings.deadlineAt`, {
	method: 'PATCH',
	headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
	body: JSON.stringify({ fields: { settings: { mapValue: { fields: { deadlineAt: { integerValue: String(Date.now() - 60000) } } } } } }),
});

// Home: archive poll A.
await page.goto(BASE + '/#');
await page.getByRole('button', { name: new RegExp(`Archive poll ${codeA}`) }).waitFor({ timeout: 20000 });
await page.getByRole('button', { name: new RegExp(`Archive poll ${codeA}`) }).click();
await page.waitForTimeout(1500);
await page.getByText(/Archived \(/).click();
await page.waitForTimeout(800);

// Case 1: open archived poll from the saved list.
await page.getByText(codeA).first().click();
const okA = await page.getByText(/Nominate the movies|only one here/i).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
check(okA, 'archived poll opens from home list');
await page.screenshot({ path: 'e2e/shots-deadline/r2-archived-click.png' });

// Case 2: open the expired poll from the active saved list.
await page.goto(BASE + '/#');
await page.getByText(codeB).first().waitFor({ timeout: 20000 });
await page.getByText(codeB).first().click();
const okB = await page.getByText(/Nominate the movies|only one here/i).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
check(okB, 'expired poll opens from home list');
const okClosed = await page.getByText('Closed').waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
check(okClosed, 'expired poll shows Closed pill');
await page.screenshot({ path: 'e2e/shots-deadline/r3-expired-click.png' });

// Case 3: cold direct load of the archived poll still works.
await page.goto(`${BASE}/#/${codeA}`);
const okC = await page.getByText(/Nominate the movies|only one here/i).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
check(okC, 'cold direct link load');

await browser.close();
console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
