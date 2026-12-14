import { describe, expect, it } from 'vitest';
import { externalOrigin, isFetchableUrl } from './classify';

describe('externalOrigin', () => {
	it('returns the origin of an external http(s) URL', () => {
		expect(externalOrigin('https://github.com/IkumaTadokoro/blog')).toBe(
			'https://github.com',
		);
		expect(externalOrigin('http://example.com/a')).toBe('http://example.com');
		expect(externalOrigin('//cdn.example.com/app.js')).toBe('https://cdn.example.com');
	});

	it('ignores internal, anchor, and non-http links', () => {
		expect(externalOrigin('/blog/astro-content-layer')).toBeNull();
		expect(externalOrigin('#footnote-label')).toBeNull();
		expect(externalOrigin('mailto:me@example.com')).toBeNull();
		expect(externalOrigin('https://ikuma-t.com/blog')).toBeNull();
		expect(externalOrigin('https://www.ikuma-t.com/')).toBeNull();
		expect(externalOrigin('http://localhost:4321/blog')).toBeNull();
		expect(externalOrigin('https://user:pass@example.com/')).toBeNull();
	});

	it('ignores private hosts', () => {
		expect(externalOrigin('http://127.0.0.1/admin')).toBeNull();
		expect(externalOrigin('http://10.1.2.3/')).toBeNull();
		expect(externalOrigin('http://192.168.1.1/')).toBeNull();
		expect(externalOrigin('http://172.16.0.1/')).toBeNull();
	});

	it('honors extra site hosts', () => {
		expect(
			externalOrigin('https://preview.example/blog', ['preview.example']),
		).toBeNull();
	});
});

describe('isFetchableUrl', () => {
	it('allows public icon URLs and rejects private ones', () => {
		expect(isFetchableUrl('https://github.com/favicon.ico')).toBe(true);
		expect(isFetchableUrl('https://ikuma-t.com/favicon.ico')).toBe(true);
		expect(isFetchableUrl('http://127.0.0.1/favicon.ico')).toBe(false);
		expect(isFetchableUrl('data:image/png;base64,aaaa')).toBe(false);
	});
});
