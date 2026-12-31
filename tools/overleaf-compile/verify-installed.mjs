// Load the built renderer or a supplied app-dist. No user profile, workspace or live network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const project = dirname(fileURLToPath(import.meta.url));
const editor = resolve(project, '../../apps/texpile-editor');
const { chromium } = createRequire(resolve(editor, 'package.json'))('@playwright/test');
const root = process.argv[2] ? resolve(process.argv[2]) : resolve(editor, 'dist');
const origin = 'https://renderer.test';
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const entry = html.match(/type="module" crossorigin src="\.\/([^"]+)"/)[1];
const workspace = readFileSync(resolve(root, entry), 'utf8').match(/WorkspaceView-[\w-]{8}\.js/)[0];
const loadErrors = [];
const loaded = new Set();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
try {
	const context = await browser.newContext({ serviceWorkers: 'block', locale: 'zh-CN' });
	await context.route('**/*', async (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== origin) return route.abort();
		const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
		const path = resolve(root, name);
		assert(path.startsWith(root + sep));
		try {
			await route.fulfill({ path });
			loaded.add(name);
		} catch (err) {
			loadErrors.push(String(err));
			await route.abort();
		}
	});
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	page.on('pageerror', (err) => {
		loadErrors.push(err.message);
		console.error(err.stack);
	});
	await page.goto(origin + '/');
	await page.waitForFunction(() => document.querySelector('#app')?.innerText?.trim().length > 12);
	const mounted = await page.evaluate(async (filename) => {
		const mod = await import('/assets/' + filename);
		return { title: document.title, buttons: document.querySelectorAll('#app button').length, workspace: Object.keys(mod).length > 0 };
	}, workspace);
	assert.equal(mounted.workspace, true);
	assert(mounted.buttons > 0);
	assert(loaded.has(entry) && loaded.has('assets/' + workspace));
	assert.deepEqual(loadErrors, []);
	console.log(`PASS: deployed ${entry}, ${workspace}, ${mounted.buttons} start screen buttons, ${loaded.size} installed files loaded.`);
} finally {
	await browser.close();
}
