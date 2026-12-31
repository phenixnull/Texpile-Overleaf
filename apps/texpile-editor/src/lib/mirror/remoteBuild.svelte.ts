import { isEngine, type Engine } from '$lib/workspace/compileCommand';
import { mirrorStatus } from './mirrorStatus.svelte';

/** A remote compiler is attached for the entire mirror lifetime, even when building locally. */
export type RemoteBuildOutput = { pdf: Uint8Array | null; log: Uint8Array | null; blg: Uint8Array | null };

export type RemoteBuildBox = { page: number; x: number; y: number; w: number; h: number };

export type RemoteBuild = {
	/** rejects with the words to show when the remote refuses the compile */
	compile(main: string | null): Promise<RemoteBuildOutput>;
	stop(): Promise<void>;
	/** a root-relative path and a 1-based line */
	syncForward(file: string, line: number): Promise<RemoteBuildBox | null>;
	syncInverse(page: number, x: number, y: number): Promise<{ file: string; line: number } | null>;
	/** the main file as a root-relative path */
	setMainFile(main: string): Promise<void>;
};

export type BuildTarget = 'cloud' | 'local';
export const localEngines = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' } as const;
type Preference = { target: BuildTarget; engine: Engine };
const DEFAULT: Preference = { target: 'cloud', engine: 'pdflatex' };

function readPreference(key: string): Preference {
	if (key) {
		try {
			const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
			if ((saved?.target === 'cloud' || saved?.target === 'local') && isEngine(saved.engine))
				return { target: saved.target, engine: saved.engine };
		} catch {
			// Storage may be unavailable. Never opt into a local run on a malformed preference.
		}
	}
	return DEFAULT;
}

class RemoteBuildSlot {
	private connected = $state.raw<RemoteBuild | null>(null);
	private choice = $state.raw<Preference>(DEFAULT);
	private key = '';

	// The mirror uses this for root-document changes regardless of the selected compiler.
	get current(): RemoteBuild | null {
		return this.connected;
	}
	set current(build: RemoteBuild | null) {
		// The temporary mirror's path can change every time a project is opened.
		const project = build && mirrorStatus.kind === 'overleaf' ? mirrorStatus.projectUrl : '';
		this.key = project ? `texpile:overleaf-build:${project}` : '';
		this.choice = readPreference(this.key);
		this.connected = build;
	}

	get preference(): Readonly<Preference> {
		return this.choice;
	}
	set preference(next: Preference) {
		if (!this.connected) return;
		this.choice = next;
		try {
			if (this.key) localStorage.setItem(this.key, JSON.stringify(next));
		} catch {
			// The choice still works for this window.
		}
	}

	get local(): boolean {
		return !!this.connected && this.choice.target === 'local';
	}

	// Build, stop and SyncTeX follow the same destination. The connection stays in place.
	get cloud(): RemoteBuild | null {
		return this.local ? null : this.connected;
	}
}

export const remoteBuild = new RemoteBuildSlot();
