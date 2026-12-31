// Production components, synthetic mirror, fresh headless test context. No external server or account.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const editor = resolve(here, '../../apps/texpile-editor');
const require = createRequire(join(editor, 'package.json'));
const { chromium } = require('@playwright/test');
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const report = join(here, '.verification');
const out = join(report, 'picker-dist');
mkdirSync(report, { recursive: true });
process.chdir(editor);

const mockEntry = `
import { mount } from 'svelte';
import './src/app.css';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import { workspaceRoot, mainFile } from '$lib/workspace/workspaceStore';
import { CompilePipeline } from '$lib/workspace/compilePipeline.svelte';
import { mirrorStatus } from '$lib/mirror/mirrorStatus.svelte';
import { remoteBuild } from '$lib/mirror/remoteBuild.svelte';
import EditorTopbar from './src/views/workspace/EditorTopbar.svelte';
import CompileCommandModal from '$lib/modals/workspace/CompileCommandModal.svelte';
overwriteGetLocale(() => 'zh-Hans');
workspaceRoot.current = 'C:/example';
mainFile.current = 'C:/example/main.tex';
mirrorStatus.begin('overleaf');
mirrorStatus.projectUrl = 'https://example.invalid/project/demo';
mirrorStatus.connection = 'online';
const events = window.fixtureEvents = [];
remoteBuild.current = {
  async compile(name) { events.push('cloud:'+name); return {pdf:null,log:null,blg:null}; },
  async stop(){}, async setMainFile(){}, async syncForward(){return null}, async syncInverse(){return null}
};
const nop = () => {};
const compiler = new CompilePipeline({
  getLoadedPath: () => mainFile.current, getCompileCommand: () => '', terminalAvailable: () => true,
  mainConfirmed: () => true, commandPending: () => false, fileExists: async () => true,
  getSession: () => ({ active:false }), getDock: () => ({runCommand(cmd) { events.push(cmd); }, interrupt:nop}),
  stat: async () => ({exists:false,mtimeMs:0,size:0}), create: nop, flushSaves: nop, refreshTree:nop,
  mountDock:nop, setPdfPaneOpen:nop, shareCompileState:nop
});
const settings = () => mount(CompileCommandModal, {
  target:document.getElementById('settings'),
  props:{open:true,buildControl:compiler,command:'',outputs:{pdf:'',log:''},advancedOpen:false,
    onSave(){ throw new Error('must not save folder config'); },onRun:compiler.runCompile}
});
mount(EditorTopbar, {target:document.getElementById('toolbar'), props:{
  loadedPath:mainFile.current, guest:false, terminalAvailable:true, buildControl:compiler, compiling:false,
  typstPreviewWanted:false,pdfPaneOpen:true,draftPaused:false,onCompile:compiler.runCompile,onStopCompile:compiler.stopCompile,
  onPauseDraft:nop,onResumeDraft:nop,onRequestCompile:nop,onConfigureCompile:settings,
  onCompileFromScratch:compiler.runCompileFromScratch,onCleanAux:compiler.runCleanAux,
  get latexmkActionsAvailable(){return compiler.latexmkActionsAvailable}, onShowOutput:nop,onShowProblems:nop,
  onTogglePdf:nop,part:'compile'
}});
`;
if (!process.argv.includes('--reuse')) {
	const entry = join(editor, 'picker-fixture.js').replaceAll('\\', '/');
	await build({
		logLevel: 'error',
		publicDir: false,
		plugins: [
			{
				name: 'compile-selector-fixture',
				enforce: 'pre',
				resolveId(id) {
					if (id === 'selector-test') return entry;
				},
				load(id) {
					if (id === entry) return mockEntry;
				}
			}
		],
		build: {
			outDir: out,
			emptyOutDir: false,
			rollupOptions: { input: 'selector-test', output: { entryFileNames: 'fixture.js' } },
			cssCodeSplit: false
		}
	});
}
const html = `<!doctype html><html lang="zh-Hans" data-theme="theme" data-mode="light">
<meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><body>
<div id="toolbar" style="padding:24px;container-type:inline-size"></div>
<div id="settings"></div><script type="module" src="/fixture.js"></script></body></html>`;
const css = (await import('node:fs'))
	.readdirSync(join(out, 'assets'))
	.filter((f) => f.endsWith('.css'))
	.map((f) => join(out, 'assets', f))
	.sort((a, b) => require('node:fs').statSync(b).mtimeMs - require('node:fs').statSync(a).mtimeMs)[0];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
try {
	const page = await browser.newPage({ viewport: { width: 680, height: 436 }, deviceScaleFactor: 1.5 });
	page.setDefaultTimeout(7000);
	const errors = [];
	page.on('pageerror', (e) => {
		errors.push(e.message);
		console.error(e.stack);
	});
	await page.route('**/*', async (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== 'https://ui.test') return route.abort();
		if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
		const file = url.pathname === '/theme.css' ? css : resolve(out, '.' + decodeURIComponent(url.pathname));
		if (!file?.startsWith(out + sep) || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
		return route.fulfill({ path: file });
	});
	const button = (name) => page.getByRole('button', { name, exact: true });
	const click = async (name) => button(name).click();
	const target = (kind) => page.getByRole('menuitemradio', { name: new RegExp(kind) });
	const events = () => page.evaluate(() => window.fixtureEvents);
	await page.goto('https://ui.test/');
	await button('云端编译').waitFor();
	await click('编译选项');
	assert.equal(await target('云端编译').getAttribute('aria-checked'), 'true');
	await page.screenshot({ path: join(report, 'compile-menu.png'), animations: 'disabled', clip: { x: 0, y: 0, width: 420, height: 250 } });
	await target('本地编译').click();
	await button('本地编译').waitFor();
	await click('编译选项');
	await page.getByText('编译设置', { exact: true }).click();
	await click('XeLaTeX');
	await page.screenshot({ path: join(report, 'compile-settings.png'), animations: 'disabled' });
	await click('取消');
	await click('编译选项');
	assert.match(await target('本地编译').innerText(), /pdfLaTeX/);
	await page.getByText('编译设置', { exact: true }).click();
	await click('XeLaTeX');
	await click('保存');
	assert.deepEqual(await events(), []);
	await page.reload();
	await button('本地编译').waitFor();
	await click('编译选项');
	assert.match(await target('本地编译').innerText(), /XeLaTeX/);
	await target('云端编译').click();
	await click('云端编译');
	await page.waitForFunction(() => window.fixtureEvents.length === 1);
	assert.deepEqual(await events(), ['cloud:main.tex']);
	await click('编译选项');
	await page.getByText('编译设置', { exact: true }).click();
	await page.getByRole('dialog').getByText('本地编译', { exact: true }).click();
	await click('保存并运行');
	await page.waitForFunction(() => window.fixtureEvents.length === 2);
	assert.match((await events())[1], /^latexmk .* -xelatex .* main\.tex$/);
	assert.deepEqual(errors, []);
	console.log('PASS: toolbar, dropdown, cancel, save, reload, engine selection, cloud and local dispatch');
} finally {
	await browser.close();
}
