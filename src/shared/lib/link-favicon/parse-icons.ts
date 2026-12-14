import { isFetchableUrl } from './classify';

type IconCandidate = {
	href: string;
	score: number;
};

const LINK_TAG = /<link\b([^>]*?)\/?>/gi;
const ATTR = /([^\s"'=<>`]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/**
 * Absolute icon URLs to try, best first, including /favicon.ico as the last fallback.
 * At most three URLs so a build does not chase every apple-touch variant.
 */
export const iconCandidateUrls = (html: string, pageUrl: string): Array<string> => {
	const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
	const baseUrl = resolveBase(withoutComments, pageUrl);
	const ranked: Array<IconCandidate> = [];

	for (const tag of withoutComments.matchAll(LINK_TAG)) {
		const attrs = parseAttrs(tag[1] ?? '');
		const rel = new Set((attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean));
		const isIcon = rel.has('icon');
		const isApple =
			rel.has('apple-touch-icon') || rel.has('apple-touch-icon-precomposed');
		if (rel.has('mask-icon') && !isIcon) continue;
		if (!isIcon && !isApple) continue;

		const href = decodeEntities(attrs.href ?? '').trim();
		if (!href || href.startsWith('javascript:')) continue;

		const absolute = href.startsWith('data:') ? href : absolutize(href, baseUrl);
		if (!absolute) continue;
		if (!href.startsWith('data:') && !isFetchableUrl(absolute)) continue;

		ranked.push({ href: absolute, score: scoreCandidate(rel, attrs, href) });
	}

	ranked.sort((a, b) => b.score - a.score);

	const urls: Array<string> = [];
	for (const candidate of ranked) {
		if (urls.includes(candidate.href)) continue;
		urls.push(candidate.href);
		if (urls.length >= 2) break;
	}

	const fallback = absolutize('/favicon.ico', baseUrl);
	if (fallback && isFetchableUrl(fallback) && !urls.includes(fallback))
		urls.push(fallback);

	return urls.slice(0, 3);
};

const resolveBase = (html: string, pageUrl: string): string => {
	const match = html.match(/<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
	const raw = decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
	if (!raw) return pageUrl;
	try {
		const resolved = new URL(raw, pageUrl);
		if (resolved.protocol === 'http:' || resolved.protocol === 'https:')
			return resolved.href;
	} catch {
		// Ignore a broken <base> and resolve icons against the page URL.
	}
	return pageUrl;
};

const absolutize = (href: string, baseUrl: string): string | null => {
	try {
		const url = new URL(href, baseUrl);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		return url.href;
	} catch {
		return null;
	}
};

const scoreCandidate = (
	rel: Set<string>,
	attrs: Record<string, string>,
	href: string,
): number => {
	const isIcon = rel.has('icon');
	let score = isIcon ? 100 : 40;
	const type = (attrs.type ?? '').toLowerCase();
	const path = href.toLowerCase().split('?')[0] ?? '';

	if (type.includes('svg') || path.endsWith('.svg')) score += 50;
	else if (type.includes('png') || path.endsWith('.png')) score += 30;
	else if (type.includes('webp') || path.endsWith('.webp')) score += 25;
	else if (type.includes('icon') || path.endsWith('.ico')) score += 15;

	const size = preferredSize(attrs.sizes ?? '');
	if (size === 'any') score += 35;
	else if (typeof size === 'number') {
		score += Math.max(0, 40 - Math.abs(size - 32));
		if (size > 128) score -= 30;
	}

	return score;
};

const preferredSize = (sizes: string): number | 'any' | null => {
	const value = sizes.trim().toLowerCase();
	if (!value) return null;
	if (value === 'any') return 'any';

	let best: number | null = null;
	for (const part of value.split(/\s+/)) {
		const match = /^(\d+)x(\d+)$/.exec(part);
		if (!match) continue;
		const size = Math.max(Number(match[1]), Number(match[2]));
		if (best === null || Math.abs(size - 32) < Math.abs(best - 32)) best = size;
	}
	return best;
};

const parseAttrs = (source: string): Record<string, string> => {
	const attrs: Record<string, string> = {};
	for (const match of source.matchAll(ATTR)) {
		const name = (match[1] ?? '').toLowerCase();
		if (!name) continue;
		attrs[name] = match[2] ?? match[3] ?? match[4] ?? '';
	}
	return attrs;
};

const decodeEntities = (value: string): string => {
	return value
		.replaceAll('&amp;', '&')
		.replaceAll('&quot;', '"')
		.replaceAll('&#39;', "'")
		.replaceAll('&apos;', "'")
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>');
};
