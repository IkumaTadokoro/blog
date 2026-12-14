import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReactElement } from 'react';
import satori, { type Font } from 'satori';
import sharp from 'sharp';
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
const TITLE_BOX = {
	left: 96,
	top: 196,
	width: OG_SIZE.width - 96 * 2,
	height: 330,
} as const;
const FONT_SIZES = [88, 80, 68, 62, 56, 52, 48, 44, 40, 36];
const MAX_LINES = 3;
const WIDTH_STEP = 8;

function titleText(segments: Array<string>, size: number, width: number): ReactElement {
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
		segments.map((segment) => h('div', { display: 'flex' }, segment)),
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
export async function fitTitle(
	title: string,
): Promise<{ segments: Array<string>; size: number; width: number; lines: number }> {
	const segments = segmentTitle(title);
	const fullWidth = TITLE_BOX.width;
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

function siteName(): ReactElement {
	return h(
		'div',
		{
			display: 'flex',
			fontFamily: FONT_FAMILY,
			fontWeight: 500,
			fontSize: 26,
			letterSpacing: 26 * 0.04,
			color: OG_COLORS.muted,
		},
		OG_SITE_NAME,
	);
}

function card(title?: string, fit?: Awaited<ReturnType<typeof fitTitle>>): ReactElement {
	const children: Array<Child> = [
		h('div', {
			position: 'absolute',
			left: 36,
			top: 36,
			right: 36,
			bottom: 36,
			border: `2px solid ${OG_COLORS.line}`,
			borderRadius: 20,
		}),
		h(
			'div',
			{ position: 'absolute', left: 96, top: 84, display: 'flex', alignItems: 'center' },
			[logoImage(44), h('div', { display: 'flex', marginLeft: 18 }, siteName())],
		),
	];
	if (title && fit) {
		children.push(
			h(
				'div',
				{
					position: 'absolute',
					left: TITLE_BOX.left,
					top: TITLE_BOX.top,
					width: TITLE_BOX.width,
					height: TITLE_BOX.height,
					display: 'flex',
					alignItems: 'center',
				},
				titleText(fit.segments, fit.size, fit.width),
			),
		);
	}
	return h(
		'div',
		{
			position: 'relative',
			display: 'flex',
			width: OG_SIZE.width,
			height: OG_SIZE.height,
			background: OG_COLORS.background,
		},
		children,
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
	return toPng(card(title, await fitTitle(title)), OG_SIZE.width, OG_SIZE.height);
}

/** タイトルなし（サイト名のみ）の 1200x630 OGP 画像。記事以外のページ用。 */
export async function renderSiteOg(): Promise<Buffer> {
	const element = h(
		'div',
		{
			position: 'relative',
			display: 'flex',
			width: OG_SIZE.width,
			height: OG_SIZE.height,
			background: OG_COLORS.background,
		},
		[
			h('div', {
				position: 'absolute',
				left: 36,
				top: 36,
				right: 36,
				bottom: 36,
				border: `2px solid ${OG_COLORS.line}`,
				borderRadius: 20,
			}),
			h(
				'div',
				{
					position: 'absolute',
					left: 0,
					top: 0,
					right: 0,
					bottom: 0,
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
				},
				[
					logoImage(150),
					h(
						'div',
						{
							display: 'flex',
							marginLeft: 40,
							fontFamily: FONT_FAMILY,
							fontWeight: 600,
							fontSize: 84,
							letterSpacing: 84 * 0.01,
							color: OG_COLORS.foreground,
						},
						OG_SITE_NAME,
					),
				],
			),
		],
	);
	return toPng(element, OG_SIZE.width, OG_SIZE.height);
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
