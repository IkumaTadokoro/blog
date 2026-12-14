import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './mobo-fonts.json';

const root = resolve(import.meta.dirname, '../../..');

function parseRanges(css: string): Array<[number, number]> {
	const ranges: Array<[number, number]> = [];
	const re = /U\+([0-9A-F]{4,6})(?:-([0-9A-F]{4,6}))?/g;
	for (const match of css.matchAll(re)) {
		const start = Number.parseInt(match[1], 16);
		const end = match[2] ? Number.parseInt(match[2], 16) : start;
		ranges.push([start, end]);
	}
	return ranges;
}

function covers(ranges: Array<[number, number]>, codePoint: number): boolean {
	return ranges.some(([start, end]) => codePoint >= start && codePoint <= end);
}

// Combining dakuten / handakuten. The source MOBO subset has never contained them.
const knownSourceGaps = new Set([0x3099, 0x309a]);

describe('MOBO chunks', () => {
	const coreCss = readFileSync(
		resolve(root, 'src/widgets/layout/document/mobo-core.css'),
		'utf8',
	);
	const restCss = readFileSync(resolve(root, `public${manifest.restCss}`), 'utf8');
	const ranges = [...parseRanges(coreCss), ...parseRanges(restCss)];

	it('publishes a core file for every shipped weight', () => {
		const cssWeights = manifest.weights.map((item) => item.cssWeight);
		expect(cssWeights).toContain(400);
		expect(cssWeights).toContain(700);
		expect(new Set(cssWeights).size).toBe(cssWeights.length);
		for (const weight of manifest.weights) {
			const path = resolve(root, `public${weight.core}`);
			expect(statSync(path).size).toBeGreaterThan(0);
		}
		expect(statSync(resolve(root, `public${manifest.restCss}`)).size).toBeGreaterThan(0);
	});

	it('keeps kana and the most common kanji in the preloaded chunk', () => {
		const core = parseRanges(coreCss);
		expect(covers(core, 0x3042)).toBe(true);
		expect(covers(core, 0x30a2)).toBe(true);
		expect(covers(core, 0x4e00)).toBe(true);
		expect(covers(core, 0x0041)).toBe(true);
	});

	it('covers kana and kanji used in existing posts', () => {
		const blog = resolve(root, 'src/data/blog');
		const missing = new Set<string>();
		const walk = (dir: string) => {
			for (const entry of readdirSync(dir)) {
				const path = resolve(dir, entry);
				if (statSync(path).isDirectory()) {
					walk(path);
					continue;
				}
				if (!entry.endsWith('.md') && !entry.endsWith('.mdx')) continue;
				const text = readFileSync(path, 'utf8');
				for (const char of text) {
					const codePoint = char.codePointAt(0);
					if (codePoint === undefined || knownSourceGaps.has(codePoint)) continue;
					const isKana = codePoint >= 0x3040 && codePoint <= 0x30ff;
					const isKanji = codePoint >= 0x3400 && codePoint <= 0x9fff;
					if ((isKana || isKanji) && !covers(ranges, codePoint)) {
						missing.add(`U+${codePoint.toString(16).toUpperCase()} ${char}`);
					}
				}
			}
		};
		walk(blog);
		expect([...missing]).toEqual([]);
	});
});
