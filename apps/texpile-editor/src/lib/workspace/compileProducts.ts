import { compileLog, rebaseLogFile } from '$lib/stores/compileLogStore';
import { parseCompileDiagnosticsInWorker } from '$lib/compileLog/parseInWorker';
import { compileEngine } from '$lib/languages/latex/intellisense/packages/loadedPackages';
import { remapDraftBodyFile } from '$lib/compileLog/draftBodyRemap';
import { projectIntelStore } from '$lib/stores/projectIntel';
import { remoteBuild } from '$lib/mirror/remoteBuild.svelte';
import { compileConfig } from './projectConfigSync.svelte';
import { workspaceRoot, mainFile, effectiveCompileFormat } from './workspaceStore';
import * as cc from './compileCommand';
import { relFromRoot, resolveCompileCommand } from './compileResolve';
import type { CompileDeps } from './compileDeps';
import { remoteOutputPath } from './remoteCompileOutputs';
import { drivesTypst, isTypstCommand } from './typstCommand';
import { joinPath, samePath } from './fileSystem';

/** Resolve artifacts for the chosen compiler. Late diagnostics cannot follow a target change. */
export class CompileProducts {
	constructor(
		private deps: CompileDeps,
		private generation: () => number,
		private stdout: () => string
	) {}

	// the output dir named in the command (-output-directory= / -outdir=), else the folder root.
	// takes an explicit command so callers that run before compileCommand hydrates can pass the settings value.
	// compile-command parsing/generation lives in compileCommand.ts; these thin wrappers supply the
	// reactive root / main-file / per-folder overrides the pure functions take as arguments
	expectedPdfPath = (cmd = this.deps.getCompileCommand()): string | null => {
		const root = workspaceRoot.current;
		const main = mainFile.current ?? this.deps.getLoadedPath();
		if (remoteBuild.cloud) return remoteOutputPath(main, 'pdf');
		if (remoteBuild.local) return cc.detectedPdfPath(resolveCompileCommand(main), root, main);
		return cc.expectedPdfPath(cmd, root, main, compileConfig.current[effectiveCompileFormat(main)].outputs.pdf);
	};

	// A zero-byte log means "the engine never really ran" for TeX, so it is ignored — but for Typst
	// it means the opposite: stderr was empty, i.e. the document compiled clean. Without this the
	// Problems panel would keep showing the previous failing run's errors after a good compile.
	// drivesTypst, not isTypstCommand: a `cd .. && tinymist ...` line compiles Typst all the same.
	logMayBeEmpty = (cmd = this.deps.getCompileCommand()): boolean => !remoteBuild.current && drivesTypst(cmd);

	expectedLogPath = (cmd = this.deps.getCompileCommand()): string | null => {
		const root = workspaceRoot.current;
		const main = mainFile.current ?? this.deps.getLoadedPath();
		if (remoteBuild.cloud) return remoteOutputPath(main, 'log');
		if (remoteBuild.local) return cc.detectedLogPath(resolveCompileCommand(main), root, main);
		return cc.expectedLogPath(cmd, root, main, compileConfig.current[effectiveCompileFormat(main)].outputs);
	};

	// live mode builds in its own folder under its own name, so its .aux is _draft/draft.aux
	expectedAuxPath = (cmd = this.deps.getCompileCommand()): string | null => {
		if (!remoteBuild.current && compileConfig.current.latex.liveMode && !isTypstCommand(cmd)) {
			const base = this.compileBaseDir(cmd);
			return base ? joinPath(base, '_draft/draft.aux') : null;
		}
		return this.expectedLogPath(cmd)?.replace(/\.log$/i, '.aux') ?? null;
	};

	// the directory the command runs in; differs from the root only under latexmk -cd
	compileBaseDir = (cmd = this.deps.getCompileCommand()): string | null =>
		remoteBuild.current
			? workspaceRoot.current
			: cc.compileBaseDir(cmd, workspaceRoot.current, mainFile.current ?? this.deps.getLoadedPath());

	// read the .log plus the sibling .blg (it reflects the LAST bib run, which stays valid
	// even on compiles where latexmk skips bibtex) and publish the parsed problems
	// stdout defaults to the last run's, which is right for the compile that produced it. The live
	// preview's own compile has none, and inheriting a stale one would attribute a previous run's
	// stdout-only errors to this log -- so that caller passes null explicitly.
	publishLogDiagnostics = async (logPath: string, mtimeMs: number, stdout: string | null = this.stdout() || null) => {
		const generation = this.generation();
		const blgPath = logPath.replace(/\.log$/i, '.blg');
		const blgText = (await this.deps.stat(blgPath)).exists ? await this.deps.readText(blgPath) : null;
		const parsed = await parseCompileDiagnosticsInWorker(await this.deps.readText(logPath), blgText, stdout, compileEngine());
		if (generation !== this.generation()) return;
		// under -cd the engine printed its paths relative to the main file's folder; make them
		// root-relative, the shape every consumer below resolves against. Skipped when the base IS
		// the root, so the ordinary case is byte-identical to before.
		const root = workspaceRoot.current;
		const base = this.compileBaseDir();
		if (root && base && !samePath(base, root)) {
			for (const e of parsed.entries) if (e.file) e.file = rebaseLogFile(e.file, base, root);
		}
		if (root && mainFile.current) remapDraftBodyFile(parsed.entries, relFromRoot(mainFile.current, root));
		// bib warnings name a key ("empty journal in Smith2020"); projectIntel knows every
		// entry's exact line, so point the row at it (LW resolves these via its citation cache)
		const bibEntries = projectIntelStore.current.bibEntries;
		for (const e of parsed.entries) {
			if (e.source !== 'bib' || e.line !== undefined) continue;
			const key = e.message.match(/\bin ['"]?([\w:.-]+)['"]?$/) ?? e.message.match(/\bentry '([^']+)'/);
			const hit = key ? bibEntries.find((b) => b.key === key[1]) : undefined;
			if (hit) {
				e.file = hit.file;
				e.line = hit.line;
			}
		}
		compileLog.current = { ...parsed, logPath, updatedAt: mtimeMs };
		this.deps.shareCompileState(); // guests get the fresh diagnostics without waiting for the intel rescan
	};

	async ensureOutputDir(cmd = this.deps.getCompileCommand()) {
		// the output dir is relative to where the command RUNS, which -cd moves into the main file's
		// folder; joining the root there would create a stray empty output/ beside the workspace
		const base = this.compileBaseDir(cmd);
		const dir = cc.compileOutDir(cmd);
		if (base && dir !== '.') {
			try {
				await this.deps.create(joinPath(base, dir), 'dir'); // mkdir -p, idempotent
			} catch {
				/* already exists */
			}
		}
	}

	// A joiner needs the CURRENT pdf + log even when no fresh compile happens: latexmk skips
	// rebuilding an up-to-date project, so finalizeCompile's mtime gate never fires and nothing is
	// pushed. Read what's on disk (located via our own compile command) and share it once when we
	// start hosting; guests request the pdf off the published rev and read the log from doc meta.
	shareExistingOutputs = async () => {
		const session = this.deps.getSession();
		if (!session.active || session.isGuest) return;
		const pdfPath = this.expectedPdfPath();
		if (pdfPath) {
			const s = await this.deps.stat(pdfPath);
			if (s.exists && s.size > 0) await session.pushPdf(pdfPath);
		}
		const logPath = this.expectedLogPath();
		if (logPath) {
			const s = await this.deps.stat(logPath);
			if (s.exists && s.size > 0) await this.publishLogDiagnostics(logPath, s.mtimeMs);
		}
	};
}
