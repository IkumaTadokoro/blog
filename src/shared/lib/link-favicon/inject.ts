/**
 * The icon stays on the same line as the text it introduces. A label that
 * fits the narrowest article line stays together. A longer label pins the
 * icon to the first word (and its trailing punctuation, such as "https://")
 * so the rest wraps with the paragraph. Japanese has no spaces, so the word
 * comes from the segmenter rather than from a whitespace token.
 *
 * Budget: 360px viewport, 16px page padding on each side, 1.75em list inset.
 * Advances are the article's 16px / 0.03em tracking, measured with MOBO for
 * CJK and Poppins W for Latin, so a nowrap run cannot widen the page.
 */
const ICON_PX = 16 + 0.28 * 16;
const LINE_PX = 360 - 32 - 1.75 * 16;
const CJK_PX = 16.5;
const LATIN_PX = 15.6;

const wordSegmenter = new Intl.Segmenter('ja', { granularity: 'word' });
const graphemeSegmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

const INLINE_TAG = new Set([
	'code',
	'strong',
	'em',
	'span',
	'b',
	'i',
	'mark',
	's',
	'del',
	'sub',
	'sup',
	'abbr',
	'kbd',
	'small',
]);

export type HastText = { type: 'text'; value: string };
export type HastComment = { type: 'comment'; value: string };
export type HastElement = {
	type: 'element';
	tagName: string;
	properties?: Record<string, unknown>;
	children: Array<HastContent>;
};
export type HastContent = HastElement | HastText | HastComment;
export type HastRoot = { type: 'root'; children: Array<HastContent> };

export const injectFavicon = (anchor: HastElement, src: string): void => {
	if (hasFavicon(anchor)) return;

	const img = faviconImage(src);
	const visible = visibleText(anchor.children).trim();
	if (visible.length > 0 && fitsWithIcon(visible)) {
		anchor.children = [leadSpan([img, ...anchor.children])];
		return;
	}

	const index = significantIndex(anchor.children);
	if (index === -1) {
		anchor.children = [leadSpan([img]), ...anchor.children];
		return;
	}

	const node = anchor.children[index];
	if (node?.type === 'text') {
		const split = firstPin(node.value);
		if (split) {
			const next: Array<HastContent> = [...anchor.children.slice(0, index)];
			if (split.leadWs) next.push({ type: 'text', value: split.leadWs });
			next.push(leadSpan([img, { type: 'text', value: split.word }]));
			if (split.rest) next.push({ type: 'text', value: split.rest });
			next.push(...anchor.children.slice(index + 1));
			anchor.children = next;
			return;
		}
	}

	if (node?.type === 'element' && INLINE_TAG.has(node.tagName)) {
		const raw = visibleText(node.children).trim();
		if (raw.length > 0 && fitsWithIcon(raw)) {
			anchor.children = [
				...anchor.children.slice(0, index),
				leadSpan([img, node]),
				...anchor.children.slice(index + 1),
			];
			return;
		}
	}

	anchor.children = [
		...anchor.children.slice(0, index),
		leadSpan([img]),
		...anchor.children.slice(index),
	];
};

export const containsMedia = (node: HastElement): boolean => {
	const media = new Set([
		'img',
		'picture',
		'svg',
		'video',
		'canvas',
		'iframe',
		'object',
		'audio',
	]);
	const stack: Array<HastContent> = [...node.children];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current?.type !== 'element') continue;
		if (media.has(current.tagName)) return true;
		stack.push(...current.children);
	}
	return false;
};

export const classList = (
	properties: Record<string, unknown> | undefined,
): Array<string> => {
	const value = properties?.className ?? properties?.class;
	if (Array.isArray(value)) return value.map(String);
	if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
	return [];
};

const faviconImage = (src: string): HastElement => ({
	type: 'element',
	tagName: 'img',
	properties: {
		src,
		alt: '',
		width: 16,
		height: 16,
		loading: 'lazy',
		decoding: 'async',
		className: ['link-favicon'],
	},
	children: [],
});

const leadSpan = (children: Array<HastContent>): HastElement => ({
	type: 'element',
	tagName: 'span',
	properties: { className: ['link-favicon-lead'] },
	children,
});

const hasFavicon = (node: HastElement): boolean => {
	const stack: Array<HastContent> = [...node.children];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current?.type !== 'element') continue;
		if (
			current.tagName === 'img' &&
			classList(current.properties).includes('link-favicon')
		) {
			return true;
		}
		stack.push(...current.children);
	}
	return false;
};

const significantIndex = (children: Array<HastContent>): number => {
	return children.findIndex((child) => {
		if (child.type === 'text') return child.value.trim().length > 0;
		return child.type === 'element' && child.tagName !== 'br';
	});
};

export const visibleText = (children: Array<HastContent>): string => {
	return children
		.map((child) => {
			if (child.type === 'text') return child.value;
			if (child.type === 'element') return visibleText(child.children);
			return '';
		})
		.join('');
};

const firstPin = (
	value: string,
): { leadWs: string; word: string; rest: string } | null => {
	const leadWs = /^\s*/.exec(value)?.[0] ?? '';
	const body = value.slice(leadWs.length);
	if (body.length === 0) return null;

	let end = 0;
	let seenWord = false;
	for (const segment of wordSegmenter.segment(body)) {
		const space = /^\s+$/.test(segment.segment);
		if (seenWord && (segment.isWordLike || space)) break;
		if (segment.isWordLike) seenWord = true;
		end = segment.index + segment.segment.length;
	}

	let word = body.slice(0, end);
	let rest = body.slice(end);
	if (!fitsWithIcon(word)) {
		const prefix = longestPrefix(word);
		rest = word.slice(prefix.length) + rest;
		word = prefix;
	}
	return { leadWs, word, rest };
};

const longestPrefix = (value: string): string => {
	let prefix = '';
	for (const segment of graphemeSegmenter.segment(value)) {
		const next = prefix + segment.segment;
		if (prefix && !fitsWithIcon(next)) break;
		prefix = next;
	}
	return prefix;
};

const fitsWithIcon = (value: string): boolean => textPx(value) + ICON_PX <= LINE_PX;

const textPx = (value: string): number => {
	let px = 0;
	for (const char of value) {
		const code = char.codePointAt(0) ?? 0;
		px += code > 0x24f ? CJK_PX : LATIN_PX;
	}
	return px;
};
