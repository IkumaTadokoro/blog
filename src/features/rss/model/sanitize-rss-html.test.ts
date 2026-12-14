import { describe, expect, it } from 'vitest';
import { sanitizeRssHtml } from './sanitize-rss-html';

describe('sanitizeRssHtml', () => {
	it('removes link favicons and keeps the link text and article images', () => {
		const html = [
			'<p><a href="https://gleam.run">',
			'<span class="link-favicon-lead">',
			'<img class="link-favicon" src="/link-favicons/abc.png" alt="" width="16" height="16">',
			'Gleam',
			'</span>',
			'</a> ',
			'<img src="/photos/a.jpg" alt="photo">',
			'</p>',
		].join('');

		const sanitized = sanitizeRssHtml(html);

		expect(sanitized).not.toContain('link-favicons');
		expect(sanitized).not.toContain('link-favicon');
		expect(sanitized).toContain('Gleam');
		expect(sanitized).toContain('https://gleam.run');
		expect(sanitized).toContain('/photos/a.jpg');
	});
});
