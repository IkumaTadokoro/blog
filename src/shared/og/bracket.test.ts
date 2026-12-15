// @vitest-environment node
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { leadingBracketBearing } from './bracket';
import { renderArticleOg } from './render';

const TITLE_LEFT = 88;

/** タイトル行（y 70〜330）で、背景と違う色の画素が最初に現れる x。 */
async function inkLeft(png: Buffer, rows: [number, number]): Promise<number> {
	const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
	const bg = [data[0], data[1], data[2]];
	let left = info.width;
	for (let y = rows[0]; y < rows[1]; y++) {
		for (let x = 0; x < left; x++) {
			const i = (y * info.width + x) * info.channels;
			const diff =
				Math.abs((data[i] ?? 0) - (bg[0] ?? 0)) +
				Math.abs((data[i + 1] ?? 0) - (bg[1] ?? 0));
			if (diff > 60) {
				left = x;
				break;
			}
		}
	}
	return left;
}

describe('leadingBracketBearing', () => {
	it('始め括弧で始まる塊だけ空きを返す', () => {
		expect(leadingBracketBearing('【ツール】')).toBeGreaterThan(0.5);
		expect(leadingBracketBearing('「引用」')).toBeGreaterThan(0.5);
		expect(leadingBracketBearing('ツール')).toBe(0);
		expect(leadingBracketBearing('】')).toBe(0);
	});
});

describe('行頭の始め括弧', () => {
	it('先頭が【でも、他の文字で始まるタイトルと左端が揃う', async () => {
		const withBracket = await inkLeft(
			await renderArticleOg('【ツール】リストをコピーする'),
			[70, 200],
		);
		const plain = await inkLeft(
			await renderArticleOg('ツールでリストをコピーする'),
			[70, 200],
		);
		expect(Math.abs(withBracket - TITLE_LEFT)).toBeLessThanOrEqual(8);
		expect(Math.abs(withBracket - plain)).toBeLessThanOrEqual(8);
	});
});
