// @vitest-environment node
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { fitTitle, renderArticleOg, renderSiteOg, renderSquareLogo } from './render';

describe('fitTitle', () => {
	it('短いタイトルは最大サイズで 1 行', async () => {
		const fit = await fitTitle('UIも2回デザインしたい');
		expect(fit.size).toBe(88);
		expect(fit.lines).toBe(1);
	});

	it('長いタイトルは 3 行以内に収まるまで小さくなる', async () => {
		const fit = await fitTitle(
			'Astro で Warning ReactDOMServer.renderToStaticNodeStream() is deprecated. が出るようになった原因と対応',
		);
		expect(fit.lines).toBeLessThanOrEqual(3);
		expect(fit.size).toBeLessThan(88);
	});
});

describe('画像サイズ', () => {
	it('記事・サイト共通は 1200x630 の PNG', async () => {
		for (const png of [await renderArticleOg('テスト'), await renderSiteOg()]) {
			const meta = await sharp(png).metadata();
			expect([meta.format, meta.width, meta.height]).toEqual(['png', 1200, 630]);
		}
	});

	it('X 用ロゴは正方形の PNG', async () => {
		const meta = await sharp(await renderSquareLogo(512)).metadata();
		expect([meta.format, meta.width, meta.height]).toEqual(['png', 512, 512]);
	});
});
