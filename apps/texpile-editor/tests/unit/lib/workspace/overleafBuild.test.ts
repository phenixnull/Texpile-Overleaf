// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { remoteBuild, type RemoteBuild } from '$lib/mirror/remoteBuild.svelte';
import { mirrorStatus } from '$lib/mirror/mirrorStatus.svelte';
import { mirrorDownloads } from '$lib/mirror/mirrorDownloads.svelte';
import { isMirrored } from '$lib/mirror/mirrorFilter';
import { mainFile, workspaceRoot } from '$lib/workspace/workspaceStore';
import { projectConfigSync } from '$lib/workspace/projectConfigSync.svelte';
import { compileLane } from '$lib/workspace/compileLane';
import { CompilePipeline, resolveCompileCommand, type CompileDeps } from '$lib/workspace/compilePipeline.svelte';
import { pdfStore } from '$lib/stores/pdfStore';
import { compileLog } from '$lib/stores/compileLogStore';
import * as Y from 'yjs';
import { OverleafDocLink } from '$lib/overleaf/ot/overleafDocLink';
import { FakeOverleafServer } from '../overleaf/ot/fakeOverleafServer';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = 'C:/work/paper';
const project = 'https://example.invalid/project/test-a';
const events: string[] = [];
const cloud: RemoteBuild = {
	compile: async (name) => {
		events.push(`cloud:${name}`);
		return { pdf: null, log: null, blg: null };
	},
	stop: async () => {
		events.push('stop-cloud');
	},
	syncForward: async () => null,
	syncInverse: async () => null,
	setMainFile: async () => {}
};
const absent = { exists: false, mtimeMs: 0, size: 0 };
const deps: CompileDeps = {
	getLoadedPath: () => null,
	getCompileCommand: () => 'stale-command {main}',
	terminalAvailable: () => true,
	mainConfirmed: () => true,
	commandPending: () => false,
	getSession: () => ({ active: false, pushPdf: async () => {} }) as never,
	getDock: () => ({ runCommand: (cmd) => events.push(cmd), interrupt: () => events.push('stop-local') }),
	stat: async () => absent,
	readText: async () => '',
	create: async () => {},
	fileUrl: (p) => p,
	flushSaves: async () => {
		events.push('saved');
	},
	refreshTree: async () => {},
	mountDock: () => {},
	setPdfPaneOpen: () => {},
	openCompileModal: () => {},
	openMainConfirm: () => {},
	fileExists: async () => true,
	clearMainFile: () => {},
	runDraftCompile: async () => {
		events.push('draft');
	},
	openTypstPreview: () => {},
	shareCompileState: () => {}
};
let compiler: CompilePipeline;

function openMirror(url: string) {
	remoteBuild.current = null;
	mirrorStatus.begin('overleaf');
	mirrorStatus.projectUrl = url;
	mirrorStatus.connection = 'online';
	remoteBuild.current = cloud;
}

beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
	events.length = 0;
	projectConfigSync.reset();
	workspaceRoot.current = root;
	mainFile.current = `${root}/main.tex`;
	compiler = new CompilePipeline(deps);
	openMirror(project);
});
afterEach(() => {
	compiler.dispose();
	remoteBuild.current = null;
	mirrorStatus.end();
	mirrorDownloads.whenIdle = null;
	pdfStore.current = null;
	compileLog.current = null;
	vi.useRealTimers();
});

describe('Overleaf compile destination', () => {
	it('keeps the default remote build and does not run the terminal', async () => {
		expect(compileLane()).toBe('remote');
		await compiler.runCompile();
		expect(events).toEqual(['saved', 'cloud:main.tex']);
		expect(compiler.busy).toBe(false);
	});

	it('chooses local compilation without detaching the live project, even with a stale command cache', async () => {
		remoteBuild.preference = { target: 'local', engine: 'pdflatex' };
		expect(compileLane()).toBe('terminal');
		expect(remoteBuild.current).toBe(cloud);
		expect(mirrorStatus.connection).toBe('online');
		expect(events).toEqual([]);
		await compiler.runCompile();
		expect(events).toEqual(['saved', expect.stringMatching(/^latexmk .* -pdf .* main\.tex$/)]);
		expect(events[1]).toContain('-norc');
		expect(events[1]).toContain('-no-shell-escape');
		expect(events[1]).toContain('-synctex=1');
		expect(events[1]).toContain('-output-directory=.texpile/local-build/pdflatex');
		compiler.stopCompile();
		expect(events.at(-1)).toBe('stop-local');
	});

	it('keeps the destination on this computer per server and project, without affecting ordinary folders', () => {
		remoteBuild.preference = { target: 'local', engine: 'xelatex' };
		openMirror(`${project}-other`);
		expect(compileLane()).toBe('remote');
		openMirror('https://second.invalid/project/test-a');
		expect(compileLane()).toBe('remote');
		openMirror(project);
		expect(compileLane()).toBe('terminal');
		expect(resolveCompileCommand(mainFile.current)).toContain('-xelatex');
		remoteBuild.current = null;
		mirrorStatus.end();
		expect(resolveCompileCommand(mainFile.current)).not.toContain('local-build');
		expect(compiler.expectedPdfPath('latexmk -pdf {main}')).toBe(`${root}/main.pdf`);
	});

	it('ignores project command and output overrides for shared sources and excludes every local artifact', () => {
		projectConfigSync.setCommand(null, 'latex', 'custom {main}');
		projectConfigSync.setOutputs(null, 'latex', { pdf: 'figures/drawing.pdf', log: 'main.log' });
		remoteBuild.preference = { target: 'local', engine: 'lualatex' };
		expect(resolveCompileCommand(mainFile.current)).toMatch(/^latexmk .* -lualatex /);
		const dir = `${root}/.texpile/local-build/lualatex`;
		expect(compiler.expectedPdfPath()).toBe(`${dir}/main.pdf`);
		expect(compiler.expectedLogPath()).toBe(`${dir}/main.log`);
		expect(compiler.expectedAuxPath()).toBe(`${dir}/main.aux`);
		for (const ext of ['pdf', 'log', 'aux', 'synctex.gz', 'blg', 'bbl', 'fls', 'nav', 'anything']) {
			expect(isMirrored(`.texpile/local-build/lualatex/main.${ext}`, false)).toBe(false);
		}
		expect(isMirrored('figures/drawing.pdf', false)).toBe(true);
		expect(isMirrored('main.tex', true)).toBe(true);
	});

	it('locks the choice during a run, then restores cloud paths and drops stale local output', async () => {
		compiler.chooseBuild('local', 'xelatex');
		await compiler.runCompile();
		compiler.chooseBuild('cloud');
		expect(compileLane()).toBe('terminal');
		compiler.stopCompile();
		pdfStore.current = 'file:local-pdf';
		compiler.chooseBuild('cloud');
		expect(pdfStore.current).toBeNull();
		expect(compiler.expectedPdfPath()).toBe(`${root}/.texpile/remote-output/main.pdf`);
		expect(remoteBuild.current).toBe(cloud);
		await compiler.runCompile();
		expect(events.at(-1)).toBe('cloud:main.tex');
		expect(remoteBuild.preference.engine).toBe('xelatex');
	});

	it('cannot launch a cancelled local build after mirrored downloads finish', async () => {
		const waiting = Promise.withResolvers<void>();
		mirrorDownloads.whenIdle = () => waiting.promise;
		remoteBuild.preference = { target: 'local', engine: 'pdflatex' };
		const run = compiler.runCompile();
		await vi.advanceTimersByTimeAsync(1);
		expect(compiler.busy).toBe(true);
		compiler.stopCompile();
		waiting.resolve();
		await run;
		await vi.advanceTimersByTimeAsync(200);
		expect(events.some((e) => e.startsWith('latexmk') || e.startsWith('cloud:'))).toBe(false);
	});

	it('does not redirect a failed cloud run to the local toolchain', async () => {
		remoteBuild.current = {
			...cloud,
			compile: async () => {
				throw new Error('offline');
			}
		};
		await compiler.runCompile();
		expect(events).toEqual(['saved']);
		expect(compileLane()).toBe('remote');
		expect(compiler.busy).toBe(false);
	});

	it('does not run a new local build if project initialization has not finished', async () => {
		remoteBuild.current = null;
		await compiler.runCompile();
		expect(events).toEqual([]);
	});

	it('keeps a local build local on missing command approval and drops a corrupt engine preference on reopen', async () => {
		compiler = new CompilePipeline({ ...deps, commandPending: () => true });
		compiler.chooseBuild('local');
		await compiler.runCompile();
		expect(events).toEqual([]);
		expect(compileLane()).toBe('terminal');
		const key = Object.keys(localStorage).find((key) => key.includes(project))!;
		localStorage.setItem(key, JSON.stringify({ target: 'local', engine: 'unknown' }));
		openMirror(project);
		expect(compileLane()).toBe('remote');
	});

	it('never dispatches the same request twice across the main-file check', async () => {
		compiler.chooseBuild('local');
		await Promise.all([compiler.runCompile(), compiler.runCompile()]);
		expect(events.filter((e) => e.startsWith('latexmk'))).toHaveLength(1);
	});

	it('keeps edits flowing both ways during a local compile and after returning to the cloud', async () => {
		const server = new FakeOverleafServer('doc', 'a', () => 0.5, 4);
		const clients = [0, 1].map(() => {
			const ytext = new Y.Doc().getText('t');
			const link = new OverleafDocLink({ docId: 'doc', ytext, socket: server.connect(), origin: Symbol(), flushDelayMs: 5 });
			return { link, ytext };
		});
		try {
			const joined = Promise.all(clients.map(({ link }) => link.join()));
			await vi.advanceTimersByTimeAsync(100);
			await joined;
			compiler.chooseBuild('local');
			await compiler.runCompile();
			clients[0].ytext.insert(1, 'b');
			await vi.advanceTimersByTimeAsync(200);
			expect(clients[1].ytext.toString()).toBe('ab');
			clients[1].ytext.insert(2, 'c');
			await vi.advanceTimersByTimeAsync(200);
			expect(clients[0].ytext.toString()).toBe('abc');
			compiler.stopCompile();
			compiler.chooseBuild('cloud');
			clients[0].ytext.insert(3, 'd');
			await vi.advanceTimersByTimeAsync(200);
			expect(server.text).toBe('abcd');
			expect(clients[1].ytext.toString()).toBe('abcd');
			expect(server.errors).toEqual([]);
			expect(remoteBuild.current).toBe(cloud);
		} finally {
			for (const { link } of clients) link.destroy();
		}
	});

	// Explicit opt-in for machines with a full TeX installation. Only compile the test fixture.
	it.runIf(process.env.TEXPILE_TEST_TEXLIVE === '1')(
		'builds PDF, citations and SyncTeX with all three real engines',
		async () => {
			const dir = mkdtempSync(join(tmpdir(), 'texpile-local-'));
			writeFileSync(
				join(dir, 'main.tex'),
				String.raw`\documentclass{article}
\begin{document}
Local build \cite{sample}.
\bibliographystyle{plain}
\bibliography{refs}
\end{document}`
			);
			writeFileSync(join(dir, 'refs.bib'), '@book{sample, author={A. Writer}, title={An Example}, year={2026}, publisher={Test}}');
			for (const engine of ['pdflatex', 'xelatex', 'lualatex'] as const) {
				compiler.chooseBuild('local', engine);
				await compiler.runCompile();
				const [program, ...args] = events.at(-1)!.split(' ');
				expect(program).toBe('latexmk');
				const out = join(dir, '.texpile', 'local-build', engine);
				mkdirSync(out, { recursive: true });
				execFileSync(program, args, { cwd: dir, windowsHide: true, timeout: 60000, stdio: 'pipe' });
				expect(readFileSync(join(out, 'main.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
				expect(readFileSync(join(out, 'main.bbl'), 'utf8')).toContain('An Example');
				expect(readFileSync(join(out, 'main.synctex.gz')).length).toBeGreaterThan(100);
				expect(readdirSync(dir).sort()).toEqual(['.texpile', 'main.tex', 'refs.bib']);
				compiler.stopCompile();
			}
		},
		180000
	);
});
