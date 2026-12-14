import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isFetchableUrl } from './classify';
import { iconContentHash, normalizeIcon } from './normalize';
import { iconCandidateUrls } from './parse-icons';

const HTML_LIMIT = 350_000;
const ICON_LIMIT = 1_500_000;
const DEFAULT_TIMEOUT_MS = 3_500;
const ORIGIN_BUDGET_MS = 8_000;
const DEFAULT_MANIFEST = 'src/shared/lib/link-favicon/manifest.json';
const DEFAULT_ASSET_DIR = 'public/link-favicons';
const PUBLIC_PREFIX = '/link-favicons';

const FETCH_HEADERS = {
	accept:
		'text/html,application/xhtml+xml,image/avif,image/webp,image/png,image/svg+xml,*/*;q=0.8',
	'user-agent':
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type CacheEntry =
	| { ok: true; href: string; source: string; bytes: number; fetchedAt: string }
	| { ok: false; reason: string; fetchedAt: string };

type Manifest = {
	version: 1;
	entries: Record<string, CacheEntry>;
};

export type FaviconStats = {
	origins: number;
	cacheHit: number;
	fetched: number;
	failed: number;
	networkMs: number;
	networkWallMs: number;
};

export type FaviconStoreOptions = {
	manifestPath?: string;
	assetDir?: string;
	publicPrefix?: string;
	fetch?: FetchLike;
	concurrency?: number;
	refresh?: boolean;
	timeoutMs?: number;
	log?: boolean;
};

const GLOBAL_KEY = Symbol.for('blog.linkFaviconStore');

type GlobalWithStore = typeof globalThis & {
	[GLOBAL_KEY]?: FaviconStore;
};

export const getFaviconStore = (): FaviconStore => {
	const g = globalThis as GlobalWithStore;
	if (!g[GLOBAL_KEY]) {
		g[GLOBAL_KEY] = new FaviconStore({ log: true });
	}
	return g[GLOBAL_KEY];
};

/**
 * Build-time favicon cache. Successful and failed lookups are written to a
 * committed manifest so later builds stay deterministic when a site is down
 * or the machine is offline. Set LINK_FAVICON_REFRESH=1 to refetch.
 */
export class FaviconStore {
	readonly stats: FaviconStats = {
		origins: 0,
		cacheHit: 0,
		fetched: 0,
		failed: 0,
		networkMs: 0,
		networkWallMs: 0,
	};

	private readonly manifestPath: string;
	private readonly assetDir: string;
	private readonly publicPrefix: string;
	private readonly fetchImpl: FetchLike;
	private readonly limit: <T>(fn: () => Promise<T>) => Promise<T>;
	private readonly refresh: boolean;
	private readonly timeoutMs: number;
	private readonly memory = new Map<string, CacheEntry>();
	private readonly inflight = new Map<string, Promise<string | null>>();
	private readonly seen = new Set<string>();
	private loadPromise: Promise<void> | null = null;
	private persistQueue: Promise<void> = Promise.resolve();
	private networkStartedAt: number | null = null;
	private networkFinishedAt: number | null = null;

	constructor(options: FaviconStoreOptions = {}) {
		this.manifestPath =
			options.manifestPath ?? path.join(process.cwd(), DEFAULT_MANIFEST);
		this.assetDir = options.assetDir ?? path.join(process.cwd(), DEFAULT_ASSET_DIR);
		this.publicPrefix = options.publicPrefix ?? PUBLIC_PREFIX;
		this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
		this.limit = createLimiter(options.concurrency ?? 8);
		this.refresh = options.refresh ?? process.env.LINK_FAVICON_REFRESH === '1';
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		if (options.log) this.scheduleLog = bindLog(() => this.formatStats());
	}

	private readonly scheduleLog: () => void = () => undefined;

	formatStats(): string {
		return `[link-favicon] origins=${this.stats.origins} cacheHit=${this.stats.cacheHit} fetched=${this.stats.fetched} failed=${this.stats.failed} networkWallMs=${this.stats.networkWallMs} networkMs=${this.stats.networkMs}`;
	}

	resolve(origin: string): Promise<string | null> {
		const pending = this.inflight.get(origin);
		if (pending) return pending;

		const task = this.resolveUncached(origin);
		this.inflight.set(origin, task);
		return task;
	}

	private async resolveUncached(origin: string): Promise<string | null> {
		await this.load();
		if (!this.seen.has(origin)) {
			this.seen.add(origin);
			this.stats.origins += 1;
		}

		if (!this.refresh) {
			const cached = await this.readHit(origin);
			if (cached !== undefined) {
				this.stats.cacheHit += 1;
				this.scheduleLog();
				return cached;
			}
		}

		const started = Date.now();
		this.noteNetworkStart();
		let entry: CacheEntry;
		try {
			entry = await this.limit(() => this.fetchEntry(origin));
		} catch (error) {
			entry = {
				ok: false,
				reason: errorReason(error),
				fetchedAt: new Date().toISOString(),
			};
		}
		this.noteNetworkEnd(Date.now() - started);
		this.memory.set(origin, entry);
		await this.persist();

		if (entry.ok) this.stats.fetched += 1;
		else this.stats.failed += 1;
		this.scheduleLog();
		return entry.ok ? entry.href : null;
	}

	private async readHit(origin: string): Promise<string | null | undefined> {
		const entry = this.memory.get(origin);
		if (!entry) return undefined;
		if (!entry.ok) return null;
		if (!this.isSafeHref(entry.href)) return undefined;
		const filename = entry.href.slice(this.publicPrefix.length + 1);
		try {
			await access(path.join(this.assetDir, filename));
			return entry.href;
		} catch {
			return undefined;
		}
	}

	private async fetchEntry(origin: string): Promise<CacheEntry> {
		const fetchedAt = new Date().toISOString();
		const budget = AbortSignal.timeout(ORIGIN_BUDGET_MS);
		let pageUrl = `${origin}/`;
		let html = '';

		try {
			const response = await this.request(pageUrl, budget);
			pageUrl = response.url || pageUrl;
			if (!isFetchableUrl(pageUrl)) {
				return { ok: false, reason: 'redirect', fetchedAt };
			}
			if (response.ok && isHtml(response)) {
				const bytes = await readLimited(response, HTML_LIMIT, true);
				html = Buffer.from(bytes).toString('utf8');
			} else {
				await response.body?.cancel().catch(() => undefined);
			}
		} catch {
			html = '';
		}

		const candidates = html ? iconCandidateUrls(html, pageUrl) : fallbackIcon(origin);
		let reason = 'no-icon';

		for (const candidate of candidates) {
			if (budget.aborted) {
				reason = 'timeout';
				break;
			}
			try {
				const saved = await this.downloadIcon(candidate, budget);
				if (!saved) {
					reason = 'invalid-image';
					continue;
				}
				return {
					ok: true,
					href: saved.href,
					source: candidate,
					bytes: saved.bytes,
					fetchedAt,
				};
			} catch (error) {
				reason = errorReason(error);
			}
		}

		return { ok: false, reason, fetchedAt };
	}

	private async downloadIcon(
		candidate: string,
		budget: AbortSignal,
	): Promise<{ href: string; bytes: number } | null> {
		const decoded = candidate.startsWith('data:') ? decodeDataUrl(candidate) : null;
		let bytes: Buffer;
		let mime: string;
		if (decoded) {
			bytes = decoded.bytes;
			mime = decoded.mime;
		} else {
			if (!isFetchableUrl(candidate)) return null;
			const response = await this.request(candidate, budget);
			const finalUrl = response.url || candidate;
			if (!response.ok || !isFetchableUrl(finalUrl)) {
				await response.body?.cancel().catch(() => undefined);
				return null;
			}
			const length = Number(response.headers.get('content-length') ?? '0');
			if (length > ICON_LIMIT) {
				await response.body?.cancel().catch(() => undefined);
				return null;
			}
			const raw = await readLimited(response, ICON_LIMIT, false);
			bytes = Buffer.from(raw);
			mime = (response.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
		}

		const normalized = await normalizeIcon(bytes, mime, candidate);
		if (!normalized) return null;
		const hash = iconContentHash(normalized.body);
		const filename = `${hash}.${normalized.ext}`;
		const href = `${this.publicPrefix}/${filename}`;
		await mkdir(this.assetDir, { recursive: true });
		const filePath = path.join(this.assetDir, filename);
		try {
			await access(filePath);
		} catch {
			await writeFile(filePath, normalized.body);
		}
		return { href, bytes: normalized.body.length };
	}

	private request(url: string, budget: AbortSignal): Promise<Response> {
		const signal = AbortSignal.any([budget, AbortSignal.timeout(this.timeoutMs)]);
		return this.fetchImpl(url, { redirect: 'follow', headers: FETCH_HEADERS, signal });
	}

	private async load(): Promise<void> {
		if (!this.loadPromise) this.loadPromise = this.readManifest();
		await this.loadPromise;
	}

	private async readManifest(): Promise<void> {
		try {
			const raw = await readFile(this.manifestPath, 'utf8');
			const parsed = JSON.parse(raw) as Partial<Manifest>;
			if (parsed.version !== 1 || !parsed.entries) return;
			for (const [origin, entry] of Object.entries(parsed.entries)) {
				this.memory.set(origin, entry);
			}
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code !== 'ENOENT') {
				console.warn('[link-favicon] manifest read failed');
			}
		}
	}

	private persist(): Promise<void> {
		const snapshot: Manifest = {
			version: 1,
			entries: Object.fromEntries(
				[...this.memory.entries()].sort(([a], [b]) => a.localeCompare(b)),
			),
		};
		const json = `${JSON.stringify(snapshot, null, '\t')}\n`;
		this.persistQueue = this.persistQueue
			.catch(() => undefined)
			.then(async () => {
				await mkdir(path.dirname(this.manifestPath), { recursive: true });
				await writeFile(this.manifestPath, json);
			});
		return this.persistQueue.catch((error: unknown) => {
			console.warn('[link-favicon] cache write failed', error);
		});
	}

	private isSafeHref(href: string): boolean {
		const escaped = this.publicPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return new RegExp(`^${escaped}/[a-f0-9]{16}\\.(png|svg)$`).test(href);
	}

	private noteNetworkStart(): void {
		if (this.networkStartedAt === null) this.networkStartedAt = Date.now();
	}

	private noteNetworkEnd(elapsedMs: number): void {
		this.networkFinishedAt = Date.now();
		this.stats.networkMs += elapsedMs;
		if (this.networkStartedAt !== null && this.networkFinishedAt !== null) {
			this.stats.networkWallMs = this.networkFinishedAt - this.networkStartedAt;
		}
	}
}

const fallbackIcon = (origin: string): Array<string> => {
	try {
		return [new URL('/favicon.ico', origin).href];
	} catch {
		return [];
	}
};

const isHtml = (response: Response): boolean => {
	const type = (response.headers.get('content-type') ?? '').toLowerCase();
	if (!type) return true;
	return (
		type.includes('text/html') ||
		type.includes('application/xhtml') ||
		type.includes('text/plain')
	);
};

const readLimited = async (
	response: Response,
	limit: number,
	stopAtHead: boolean,
): Promise<Uint8Array> => {
	const reader = response.body?.getReader();
	if (!reader) return new Uint8Array();

	const chunks: Array<Uint8Array> = [];
	let total = 0;
	let text = '';
	const decoder = stopAtHead ? new TextDecoder() : null;
	try {
		while (total < limit) {
			const { done, value } = await reader.read();
			if (done || !value) break;
			const slice =
				total + value.byteLength > limit ? value.slice(0, limit - total) : value;
			chunks.push(slice);
			total += slice.byteLength;
			if (decoder) {
				text += decoder.decode(slice, { stream: true });
				if (/<\/head>/i.test(text)) break;
			}
		}
	} finally {
		await reader.cancel().catch(() => undefined);
	}

	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
};

const decodeDataUrl = (href: string): { bytes: Buffer; mime: string } | null => {
	const match = /^data:([^,]*),([\s\S]*)$/.exec(href);
	if (!match) return null;
	const meta = match[1] ?? '';
	const data = match[2] ?? '';
	const mime = meta.split(';')[0] || 'application/octet-stream';
	try {
		const bytes = /;base64/i.test(meta)
			? Buffer.from(data, 'base64')
			: Buffer.from(decodeURIComponent(data), 'utf8');
		if (bytes.length === 0 || bytes.length > ICON_LIMIT) return null;
		return { bytes, mime };
	} catch {
		return null;
	}
};

const errorReason = (error: unknown): string => {
	if (
		error instanceof Error &&
		(error.name === 'TimeoutError' || error.name === 'AbortError')
	) {
		return 'timeout';
	}
	return 'network';
};

const createLimiter = (concurrency: number) => {
	let active = 0;
	const queue: Array<() => void> = [];
	return async <T>(fn: () => Promise<T>): Promise<T> => {
		if (active >= concurrency) {
			await new Promise<void>((resolve) => {
				queue.push(resolve);
			});
		}
		active += 1;
		try {
			return await fn();
		} finally {
			active -= 1;
			queue.shift()?.();
		}
	};
};

const bindLog = (format: () => string): (() => void) => {
	const g = globalThis as typeof globalThis & { __linkFaviconLog?: boolean };
	if (!g.__linkFaviconLog) {
		g.__linkFaviconLog = true;
		process.on('exit', () => {
			const line = format();
			if (line.includes('origins=0 ')) return;
			console.log(line);
		});
	}
	return () => undefined;
};
