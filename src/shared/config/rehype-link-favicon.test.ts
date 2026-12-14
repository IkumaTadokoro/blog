import rehypeStringify from 'rehype-stringify';
import { unified } from 'unified';
import { VFile } from 'vfile';
import { describe, expect, it } from 'vitest';
import { type HastElement, type HastRoot, visibleText } from '../lib/link-favicon/inject';
import { type RehypeLinkFaviconOptions, rehypeLinkFavicon } from './rehype-link-favicon';

type FaviconTransform = (tree: HastRoot, file: VFile) => Promise<void>;

const createPlugin = rehypeLinkFavicon as unknown as (
	options?: RehypeLinkFaviconOptions,
) => FaviconTransform;

const text = (value: string) => ({ type: 'text' as const, value });

const el = (
	tagName: string,
	properties: Record<string, unknown>,
	children: HastElement['children'],
): HastElement => ({
	type: 'element',
	tagName,
	properties,
	children,
});

const run = async (tree: HastRoot, filePath = '/repo/src/data/blog/post/index.md') => {
	const calls: Array<string> = [];
	const transform = createPlugin({
		resolveOrigin: async (origin) => {
			calls.push(origin);
			if (origin === 'https://down.example') return null;
			return `/link-favicons/${new URL(origin).hostname}.png`;
		},
	});
	await transform(tree, new VFile({ path: filePath }));
	return calls;
};

const faviconCount = (node: HastElement | HastRoot): number => {
	let count = 0;
	const stack = [...node.children];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current?.type !== 'element') continue;
		const className = current.properties?.className;
		const classes = Array.isArray(className) ? className.map(String) : [];
		if (classes.includes('link-favicon')) count += 1;
		stack.push(...current.children);
	}
	return count;
};

describe('rehypeLinkFavicon', () => {
	it('prepends an icon to external prose links and stringifies decorative attributes', async () => {
		const link = el('a', { href: 'https://gleam.run/docs' }, [text('Gleam')]);
		const tree: HastRoot = { type: 'root', children: [el('p', {}, [link])] };
		const calls = await run(tree);

		expect(calls).toEqual(['https://gleam.run']);
		expect(visibleText(link.children)).toBe('Gleam');
		const html = unified()
			.use(rehypeStringify)
			.stringify(tree as never);
		expect(html).toContain('alt=""');
		expect(html).toContain('width="16"');
		expect(html).toContain('height="16"');
		expect(html).toContain('loading="lazy"');
		expect(html).toContain('decoding="async"');
		expect(html).toMatch(/class="link-favicon"/);
		expect(html).toContain('src="/link-favicons/gleam.run.png"');
	});

	it('resolves each origin once', async () => {
		const tree: HastRoot = {
			type: 'root',
			children: [
				el('p', {}, [
					el('a', { href: 'https://github.com/a' }, [text('one')]),
					el('a', { href: 'https://github.com/b' }, [text('two')]),
				]),
			],
		};
		const calls = await run(tree);
		expect(calls).toEqual(['https://github.com']);
	});

	it('skips internal links, anchors, footnotes, headings, code, images, and other files', async () => {
		const tree: HastRoot = {
			type: 'root',
			children: [
				el('p', {}, [el('a', { href: '/talk' }, [text('talks')])]),
				el('p', {}, [el('a', { href: 'https://ikuma-t.com/blog' }, [text('home')])]),
				el('p', {}, [el('a', { href: '#fn-1', dataFootnoteRef: '' }, [text('1')])]),
				el('p', {}, [
					el('a', { href: '#fnref-1', dataFootnoteBackref: '' }, [text('↩')]),
				]),
				el('h2', {}, [el('a', { href: 'https://gleam.run' }, [text('Gleam')])]),
				el('pre', {}, [
					el('code', {}, [el('a', { href: 'https://gleam.run' }, [text('gleam')])]),
				]),
				el('p', {}, [
					el('a', { href: 'https://example.com/pic' }, [
						el('img', { src: '/pic.png', alt: '' }, []),
					]),
				]),
				el('p', {}, [el('a', { href: 'https://example.com' }, [text('Example')])]),
			],
		};

		const calls = await run(tree);
		expect(calls).toEqual(['https://example.com']);
		expect(faviconCount(tree)).toBe(1);

		const other: HastRoot = {
			type: 'root',
			children: [el('p', {}, [el('a', { href: 'https://gleam.run' }, [text('Gleam')])])],
		};
		const otherCalls = await run(other, '/repo/src/pages/index.astro');
		expect(otherCalls).toEqual([]);
		expect(faviconCount(other)).toBe(0);
	});

	it('leaves the link unchanged when the icon cannot be resolved', async () => {
		const link = el('a', { href: 'https://down.example/docs' }, [text('docs')]);
		const tree: HastRoot = { type: 'root', children: [link] };
		await run(tree);
		expect(link.children).toEqual([text('docs')]);
	});
});
