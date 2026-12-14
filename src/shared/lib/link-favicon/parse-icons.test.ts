import { describe, expect, it } from 'vitest';
import { iconCandidateUrls } from './parse-icons';

const page = 'https://example.com/blog/post';

describe('iconCandidateUrls', () => {
	it('prefers a small SVG icon and falls back to /favicon.ico', () => {
		const html = `
			<link rel="mask-icon" href="/mask.svg">
			<link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
			<link rel="icon" href="/icon-16.png" sizes="16x16" type="image/png">
			<link rel="icon" href="/icon.svg" type="image/svg+xml" sizes="any">
			<link rel="shortcut icon" href="/favicon.ico">
		`;
		const urls = iconCandidateUrls(html, page);

		expect(urls[0]).toBe('https://example.com/icon.svg');
		expect(urls).toContain('https://example.com/favicon.ico');
		expect(urls).not.toContain('https://example.com/mask.svg');
		expect(urls.length).toBeLessThanOrEqual(3);
	});

	it('resolves relative icons against <base href>', () => {
		const html = `
			<base href="https://cdn.example.com/assets/">
			<link rel="icon" href="favicon.png">
		`;
		expect(iconCandidateUrls(html, page)[0]).toBe(
			'https://cdn.example.com/assets/favicon.png',
		);
	});

	it('uses /favicon.ico when the page has no icon links', () => {
		expect(
			iconCandidateUrls('<html><head></head></html>', 'https://example.com/'),
		).toEqual(['https://example.com/favicon.ico']);
	});

	it('ignores icons commented out and private icon URLs', () => {
		const html = `
			<!-- <link rel="icon" href="/hidden.png"> -->
			<link rel="icon" href="http://127.0.0.1/secret.ico">
			<link rel="icon" href="/ok.png">
		`;
		const urls = iconCandidateUrls(html, 'https://example.com/');
		expect(urls[0]).toBe('https://example.com/ok.png');
		expect(urls.some((url) => url.includes('hidden') || url.includes('127.0.0.1'))).toBe(
			false,
		);
	});
});
