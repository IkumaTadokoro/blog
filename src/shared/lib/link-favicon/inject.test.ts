import { describe, expect, it } from 'vitest';
import { type HastElement, injectFavicon, visibleText } from './inject';

const text = (value: string) => ({ type: 'text' as const, value });

const anchor = (children: HastElement['children']): HastElement => ({
	type: 'element',
	tagName: 'a',
	properties: { href: 'https://gleam.run' },
	children,
});

const leadElement = (node: HastElement): HastElement => {
	const child = node.children[0];
	if (child?.type !== 'element') throw new Error('expected a lead element');
	return child;
};

describe('injectFavicon', () => {
	it('keeps a short label, including spaces, with the icon', () => {
		const node = anchor([text('Content Layer')]);
		injectFavicon(node, '/link-favicons/astro.png');

		const span = leadElement(node);
		expect(span.tagName).toBe('span');
		expect(span.properties?.className).toEqual(['link-favicon-lead']);
		expect(visibleText(span.children)).toBe('Content Layer');
		const img = span.children[0];
		expect(img?.type).toBe('element');
		if (img?.type !== 'element') return;
		expect(img.properties).toMatchObject({
			src: '/link-favicons/astro.png',
			alt: '',
			width: 16,
			height: 16,
			loading: 'lazy',
			decoding: 'async',
			className: ['link-favicon'],
		});
	});

	it('pins the icon to the first short word when the label is long', () => {
		const node = anchor([
			text('Gleam and then a long explanation that exceeds the limit'),
		]);
		injectFavicon(node, '/link-favicons/gleam.png');

		expect(visibleText(leadElement(node).children)).toBe('Gleam');
		expect(node.children[1]).toMatchObject({
			type: 'text',
			value: ' and then a long explanation that exceeds the limit',
		});
	});

	it('pins a long Japanese title to the first word so the rest can wrap', () => {
		const label = 'データベース中心の設計になってしまう問題と闘う - laiso';
		const node = anchor([text(label)]);
		injectFavicon(node, '/link-favicons/laiso.png');

		expect(visibleText(leadElement(node).children)).toBe('データベース');
		expect(node.children[1]).toMatchObject({
			type: 'text',
			value: '中心の設計になってしまう問題と闘う - laiso',
		});
	});

	it('keeps a long URL breakable after the scheme', () => {
		const url = 'https://example.com/very/long/path/that-exceeds-limit';
		const node = anchor([text(url)]);
		injectFavicon(node, '/link-favicons/example.png');

		expect(visibleText(leadElement(node).children)).toBe('https://');
		expect(node.children[1]).toMatchObject({
			type: 'text',
			value: 'example.com/very/long/path/that-exceeds-limit',
		});
	});

	it('does not nowrap a single token wider than the column', () => {
		const label = 'W'.repeat(40);
		const node = anchor([text(label)]);
		injectFavicon(node, '/link-favicons/example.png');

		const pinned = visibleText(leadElement(node).children);
		expect(pinned.length).toBeGreaterThan(0);
		expect(pinned.length).toBeLessThan(label.length);
		expect(node.children[1]).toMatchObject({
			type: 'text',
			value: label.slice(pinned.length),
		});
	});

	it('keeps a short code label outside the code chip', () => {
		const code: HastElement = {
			type: 'element',
			tagName: 'code',
			properties: {},
			children: [text('gleam')],
		};
		const node = anchor([code]);
		injectFavicon(node, '/link-favicons/gleam.png');

		expect(leadElement(node).children[1]).toMatchObject({
			type: 'element',
			tagName: 'code',
		});
	});

	it('does not inject twice', () => {
		const node = anchor([text('Gleam')]);
		injectFavicon(node, '/link-favicons/gleam.png');
		injectFavicon(node, '/link-favicons/gleam.png');
		expect(node.children).toHaveLength(1);
	});
});
