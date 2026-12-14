import type { Plugin } from 'unified';
import { externalOrigin } from '../lib/link-favicon/classify';
import {
	classList,
	containsMedia,
	type HastContent,
	type HastElement,
	type HastRoot,
	injectFavicon,
	visibleText,
} from '../lib/link-favicon/inject';
import { getFaviconStore } from '../lib/link-favicon/store';
import { SITE } from './site';

const SKIP_ANCESTOR = new Set([
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'pre',
	'code',
	'script',
	'style',
	'svg',
	'textarea',
	'a',
]);

export type RehypeLinkFaviconOptions = {
	/** Defaults to markdown files under src/data/blog. */
	matchFile?: (filePath: string | undefined) => boolean;
	resolveOrigin?: (origin: string) => Promise<string | null>;
	siteHosts?: Array<string>;
};

/**
 * Prepend a build-time favicon to external links in blog articles.
 *
 * Skips headings (anchor links and heading typography), code, image wraps,
 * footnote markers, and in-site links. Raw HTML embeds stay untouched because
 * this plugin runs before rehype-raw.
 */
export const rehypeLinkFavicon: Plugin<[RehypeLinkFaviconOptions?]> = (options = {}) => {
	const matchFile = options.matchFile ?? isBlogMarkdown;
	const resolveOrigin =
		options.resolveOrigin ?? ((origin: string) => getFaviconStore().resolve(origin));
	const extraHosts = options.siteHosts ?? defaultSiteHosts();

	return async (tree, file) => {
		const filePath = typeof file.path === 'string' ? file.path : file.history[0];
		if (!matchFile(filePath)) return;

		const targets: Array<{ node: HastElement; origin: string }> = [];
		collectAnchors(tree as HastRoot, [], (node, ancestors) => {
			if (ancestors.some((ancestor) => SKIP_ANCESTOR.has(ancestor.tagName))) return;
			if (isFootnoteChrome(node) || containsMedia(node)) return;
			if (visibleText(node.children).trim() === '') return;

			const href = readHref(node);
			if (!href) return;
			const origin = externalOrigin(href, extraHosts);
			if (!origin) return;
			targets.push({ node, origin });
		});

		const resolved = new Map<string, string | null>();
		await Promise.all(
			[...new Set(targets.map((target) => target.origin))].map(async (origin) => {
				try {
					resolved.set(origin, await resolveOrigin(origin));
				} catch {
					resolved.set(origin, null);
				}
			}),
		);

		for (const target of targets) {
			const src = resolved.get(target.origin);
			if (src) injectFavicon(target.node, src);
		}
	};
};

export const isBlogMarkdown = (filePath: string | undefined): boolean => {
	if (!filePath) return false;
	return filePath.replaceAll('\\', '/').includes('/src/data/blog/');
};

const defaultSiteHosts = (): Array<string> => {
	try {
		return [new URL(SITE.siteUrl).hostname];
	} catch {
		return [];
	}
};

const collectAnchors = (
	node: HastRoot | HastContent,
	ancestors: Array<HastElement>,
	visit: (node: HastElement, ancestors: Array<HastElement>) => void,
): void => {
	if (node.type !== 'element' && node.type !== 'root') return;
	const nextAncestors = node.type === 'element' ? [...ancestors, node] : ancestors;
	for (const child of node.children) {
		if (child.type === 'element' && child.tagName === 'a') visit(child, nextAncestors);
		collectAnchors(child, nextAncestors, visit);
	}
};

const isFootnoteChrome = (node: HastElement): boolean => {
	const properties = node.properties ?? {};
	if ('dataFootnoteRef' in properties || 'dataFootnoteBackref' in properties) return true;
	return classList(properties).some(
		(name) =>
			name === 'footnote-ref' ||
			name === 'footnote-backref' ||
			name === 'data-footnote-backref',
	);
};

const readHref = (node: HastElement): string | null => {
	const href = node.properties?.href;
	if (typeof href === 'string') return href;
	if (Array.isArray(href)) return href.map(String).join('');
	return null;
};
