import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReactElement } from 'react';
import satori, { type Font } from 'satori';
import sharp from 'sharp';
import { leadingBracketBearing } from './bracket';
import { LOGO_PATH, LOGO_STROKE_WIDTH, LOGO_VIEW_BOX } from './logo';
import { OG_COLORS, OG_SITE_NAME, OG_SIZE } from './palette';
import { segmentTitle } from './segment';

const root = process.cwd();
const FONT_FILES = {
	poppinsMedium: 'node_modules/@fontsource/poppins/files/poppins-latin-500-normal.woff',
	poppinsSemiBold: 'node_modules/@fontsource/poppins/files/poppins-latin-600-normal.woff',
	moboSemiBold: 'src/shared/og/fonts/mobo-semibold-og.woff',
} as const;

let fontsPromise: Promise<Array<Font>> | undefined;

/** Poppins（欧文）→ MOBO（和文）の順。satori は文字ごとに先頭から合うフォントを探す。 */
function loadFonts(): Promise<Array<Font>> {
	fontsPromise ??= (async () => {
		const read = (file: string) => readFile(path.join(root, file));
		const [poppinsMedium, poppinsSemiBold, moboSemiBold] = await Promise.all([
			read(FONT_FILES.poppinsMedium),
			read(FONT_FILES.poppinsSemiBold),
			read(FONT_FILES.moboSemiBold),
		]);
		return [
			{ name: 'Poppins', data: poppinsMedium, weight: 500, style: 'normal' },
			{ name: 'Poppins', data: poppinsSemiBold, weight: 600, style: 'normal' },
			{ name: 'MOBO', data: moboSemiBold, weight: 500, style: 'normal' },
			{ name: 'MOBO', data: moboSemiBold, weight: 600, style: 'normal' },
		] satisfies Array<Font>;
	})();
	return fontsPromise;
}

type Style = Record<string, string | number>;
type Child = ReactElement | string;

function h(
	type: string,
	style: Style,
	children?: Child | Array<Child>,
	props: Record<string, unknown> = {},
): ReactElement {
	return { type, props: { ...props, style, children } } as unknown as ReactElement;
}

function logoDataUri(color: string): string {
	const { x, y, width, height } = LOGO_VIEW_BOX;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" fill="none"><path d="${LOGO_PATH}" stroke="${color}" stroke-width="${LOGO_STROKE_WIDTH}" stroke-linecap="round"/></svg>`;
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function logoImage(height: number): ReactElement {
	const { width, height: viewHeight } = LOGO_VIEW_BOX;
	return h('img', { display: 'flex' }, undefined, {
		src: logoDataUri(OG_COLORS.foreground),
		width: Math.round((height * width) / viewHeight),
		height,
	});
}

const FONT_FAMILY = 'Poppins, MOBO';
const LINE_HEIGHT = 1.38;
const TITLE_BOX = { left: 88, top: 84, width: 1024 } as const;
const FONT_SIZES = [88, 80, 68, 62, 56, 52, 48, 44, 40, 36];
const MAX_LINES = 3;
const WIDTH_STEP = 8;

function titleText(
	segments: Array<string>,
	size: number,
	width: number,
	trimmed: ReadonlySet<number> = new Set(),
): ReactElement {
	return h(
		'div',
		{
			display: 'flex',
			flexWrap: 'wrap',
			width,
			fontFamily: FONT_FAMILY,
			fontWeight: 600,
			fontSize: size,
			lineHeight: LINE_HEIGHT,
			letterSpacing: size * 0.01,
			color: OG_COLORS.foreground,
			whiteSpace: 'pre',
		},
		segments.map((segment, index) => {
			const marginLeft = trimmed.has(index) ? -leadingBracketBearing(segment) * size : 0;
			const element = h('div', { display: 'flex', marginLeft }, segment);
			return { ...element, key: `seg-${index}` } as ReactElement;
		}),
	);
}

async function measureLines(
	segments: Array<string>,
	size: number,
	width: number,
): Promise<{ lines: number; overflow: boolean }> {
	let right = 0;
	const svg = await satori(titleText(segments, size, width), {
		width,
		fonts: await loadFonts(),
		onNodeDetected: (node) => {
			right = Math.max(right, node.left + node.width);
		},
	});
	const height = Number(svg.match(/<svg[^>]*\sheight="([\d.]+)"/)?.[1] ?? 0);
	return {
		lines: Math.round(height / (size * LINE_HEIGHT)),
		overflow: right > width + 0.5,
	};
}

/**
 * 3 行以内・はみ出しなしで収まる最大のフォントサイズと、
 * 行数を保ったまま最も狭い幅（text-wrap: balance 相当）を探す。
 * 長い英単語は折り返せないので、はみ出す場合はフォントを小さくして収める。
 */
async function fitSize(
	title: string,
): Promise<{ segments: Array<string>; size: number; width: number; lines: number }> {
	const segments = segmentTitle(title);
	const fullWidth: number = TITLE_BOX.width;
	let smallest = {
		size: FONT_SIZES[FONT_SIZES.length - 1] as number,
		width: fullWidth,
		lines: MAX_LINES,
	};
	for (const size of FONT_SIZES) {
		const full = await measureLines(segments, size, fullWidth);
		smallest = { size, width: fullWidth, lines: full.lines };
		if (full.lines > MAX_LINES || full.overflow) continue;
		let low = Math.floor(fullWidth / 2 / WIDTH_STEP) * WIDTH_STEP;
		let high = fullWidth;
		while (high - low > WIDTH_STEP) {
			const mid = Math.floor((low + high) / 2 / WIDTH_STEP) * WIDTH_STEP;
			const result = await measureLines(segments, size, mid);
			if (result.lines <= full.lines && !result.overflow) high = mid;
			else low = mid;
		}
		return { segments, size, width: high, lines: full.lines };
	}
	return { segments, ...smallest };
}

/** 折り返した結果、行頭に来た塊の index（左端が 0 の塊）。 */
async function findLineStarts(
	segments: Array<string>,
	size: number,
	width: number,
): Promise<Set<number>> {
	const starts = new Set<number>();
	await satori(titleText(segments, size, width), {
		width,
		fonts: await loadFonts(),
		onNodeDetected: (node) => {
			const match = /^seg-(\d+)$/.exec(String(node.key ?? ''));
			if (match && node.left < 0.5) starts.add(Number(match[1]));
		},
	});
	return starts;
}

/** タイトルのサイズと折り返しを決め、行頭の始め括弧（左側の空き）を詰める対象も返す。 */
export async function fitTitle(title: string) {
	const fit = await fitSize(title);
	const trimmed = new Set<number>();
	if (fit.segments.some((segment) => leadingBracketBearing(segment) > 0)) {
		for (const index of await findLineStarts(fit.segments, fit.size, fit.width)) {
			if (leadingBracketBearing(fit.segments[index] ?? '') > 0) trimmed.add(index);
		}
	}
	return { ...fit, trimmed };
}

function siteName(): ReactElement {
	return h(
		'div',
		{
			display: 'flex',
			fontFamily: FONT_FAMILY,
			fontWeight: 500,
			fontSize: 28,
			letterSpacing: 28 * 0.04,
			color: OG_COLORS.muted,
		},
		OG_SITE_NAME,
	);
}

/** 左上にタイトル、左下にロゴ（とサイト名）を置く。 */
function card(
	_title: string,
	fit: Awaited<ReturnType<typeof fitTitle>>,
	withSiteName: boolean,
): ReactElement {
	const footer: Array<Child> = [logoImage(52)];
	if (withSiteName)
		footer.push(h('div', { display: 'flex', marginLeft: 20 }, siteName()));
	return h(
		'div',
		{
			position: 'relative',
			display: 'flex',
			width: OG_SIZE.width,
			height: OG_SIZE.height,
			background: OG_COLORS.background,
		},
		[
			h(
				'div',
				{
					position: 'absolute',
					left: TITLE_BOX.left,
					top: TITLE_BOX.top,
					display: 'flex',
				},
				titleText(fit.segments, fit.size, fit.width, fit.trimmed),
			),
			h(
				'div',
				{
					position: 'absolute',
					left: 88,
					bottom: 68,
					display: 'flex',
					alignItems: 'center',
				},
				footer,
			),
		],
	);
}

async function toPng(
	element: ReactElement,
	width: number,
	height: number,
): Promise<Buffer> {
	const svg = await satori(element, { width, height, fonts: await loadFonts() });
	return sharp(Buffer.from(svg)).png().toBuffer();
}

/** 記事タイトル入りの 1200x630 OGP 画像。 */
export async function renderArticleOg(title: string): Promise<Buffer> {
	return toPng(card(title, await fitTitle(title), true), OG_SIZE.width, OG_SIZE.height);
}

/** 記事以外のページ用。タイトル位置にサイト名、左下にロゴだけを置く。 */
export async function renderSiteOg(): Promise<Buffer> {
	return toPng(
		card(OG_SITE_NAME, await fitTitle(OG_SITE_NAME), false),
		OG_SIZE.width,
		OG_SIZE.height,
	);
}

/** X の summary カード用の正方形ロゴ画像。 */
export async function renderSquareLogo(size = 512): Promise<Buffer> {
	const logoHeight = Math.round(size * 0.42);
	const element = h(
		'div',
		{
			display: 'flex',
			width: size,
			height: size,
			alignItems: 'center',
			justifyContent: 'center',
			background: OG_COLORS.background,
		},
		logoImage(logoHeight),
	);
	return toPng(element, size, size);
}
