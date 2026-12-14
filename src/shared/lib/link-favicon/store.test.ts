// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { FaviconStore } from './store';

const PNG_1X1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64',
);

const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="4"/></svg>';

const dirs: Array<string> = [];

afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

const tempPaths = async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'link-favicon-'));
	dirs.push(dir);
	return {
		dir,
		manifestPath: path.join(dir, 'manifest.json'),
		assetDir: path.join(dir, 'assets'),
	};
};

const tempStore = (
	paths: { manifestPath: string; assetDir: string },
	fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
) => {
	return new FaviconStore({
		...paths,
		fetch: fetchImpl,
		log: false,
	});
};

describe('FaviconStore', () => {
	it('downloads an icon, normalizes it to PNG, and reuses the cache', async () => {
		const calls: Array<string> = [];
		const paths = await tempPaths();
		const fetchImpl = async (input: string) => {
			const url = String(input);
			calls.push(url);
			if (url.endsWith('/icon.png')) {
				return new Response(PNG_1X1, {
					status: 200,
					headers: { 'content-type': 'image/png' },
				});
			}
			return new Response(
				'<!doctype html><html><head><link rel="icon" href="/icon.png" type="image/png"></head></html>',
				{ status: 200, headers: { 'content-type': 'text/html' } },
			);
		};
		const store = tempStore(paths, fetchImpl);

		const href = await store.resolve('https://example.com');
		expect(href).toMatch(/^\/link-favicons\/[a-f0-9]{16}\.png$/);
		expect(calls).toHaveLength(2);

		const cached = tempStore(paths, fetchImpl);
		expect(await cached.resolve('https://example.com')).toBe(href);
		expect(calls).toHaveLength(2);

		const filename = href?.split('/').pop() ?? '';
		const bytes = await readFile(path.join(paths.assetDir, filename));
		const meta = await sharp(bytes).metadata();
		expect(meta.format).toBe('png');
		expect(meta.width).toBeLessThanOrEqual(32);
		expect(meta.height).toBeLessThanOrEqual(32);

		const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
		expect(manifest.entries['https://example.com'].ok).toBe(true);
		expect(store.stats).toMatchObject({ origins: 1, fetched: 1, failed: 0 });
		expect(cached.stats).toMatchObject({ origins: 1, cacheHit: 1, fetched: 0 });
	});

	it('keeps a safe SVG', async () => {
		const paths = await tempPaths();
		const store = tempStore(paths, async (input) => {
			const url = String(input);
			if (url.endsWith('.svg')) {
				return new Response(SVG, {
					status: 200,
					headers: { 'content-type': 'image/svg+xml' },
				});
			}
			return new Response(
				'<!doctype html><link rel="icon" href="/favicon.svg" type="image/svg+xml">',
				{ status: 200, headers: { 'content-type': 'text/html' } },
			);
		});

		const href = await store.resolve('https://icons.example');
		expect(href).toMatch(/\.svg$/);
	});

	it('records a miss and does not fail the next lookup when the host is down', async () => {
		let calls = 0;
		const paths = await tempPaths();
		const fetchImpl = async () => {
			calls += 1;
			throw new Error('offline');
		};
		const store = tempStore(paths, fetchImpl);

		expect(await store.resolve('https://down.example')).toBeNull();
		expect(calls).toBe(2);
		expect(store.stats.failed).toBe(1);

		const cached = tempStore(paths, fetchImpl);
		expect(await cached.resolve('https://down.example')).toBeNull();
		expect(calls).toBe(2);
		expect(cached.stats.cacheHit).toBe(1);

		const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
		expect(manifest.entries['https://down.example']).toMatchObject({ ok: false });
	});
});
