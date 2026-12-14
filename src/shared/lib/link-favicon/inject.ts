/**
 * Short labels stay on one line with the icon. Latin labels can be longer
 * because the glyphs are narrow; CJK labels stay shorter so a 390px column
 * does not overflow. Longer labels only pin the icon to a short first word.
 */
const SHORT_WORD = 24;
const LATIN_LABEL = 48;
const CJK_LABEL = 18;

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
	if (visible.length > 0 && charLength(visible) <= labelLimit(visible)) {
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
		const split = firstWord(node.value);
		if (split && charLength(split.word) <= SHORT_WORD) {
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
		const split = firstWord(raw);
		if (split && split.rest.trim() === '' && charLength(split.word) <= SHORT_WORD) {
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

const firstWord = (
	value: string,
): { leadWs: string; word: string; rest: string } | null => {
	const match = /^(\s*)(\S+)([\s\S]*)$/.exec(value);
	if (!match?.[2]) return null;
	return { leadWs: match[1] ?? '', word: match[2], rest: match[3] ?? '' };
};

const charLength = (value: string): number => [...value].length;

const labelLimit = (value: string): number => {
	const wide = [...value].some((char) => (char.codePointAt(0) ?? 0) > 0x24f);
	return wide ? CJK_LABEL : LATIN_LABEL;
};
