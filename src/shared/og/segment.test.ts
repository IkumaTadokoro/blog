import { describe, expect, it } from 'vitest';
import { segmentTitle } from './segment';

describe('segmentTitle', () => {
	it('英単語は分割せず、空白は直前の塊に付く', () => {
		expect(segmentTitle('Make Impossible States')).toEqual([
			'Make ',
			'Impossible ',
			'States',
		]);
	});

	it('日本語は文節単位に分かれ、つなぎ直すと元のタイトルに戻る', () => {
		const title = 'UIも2回デザインしたい';
		const segments = segmentTitle(title);
		expect(segments.length).toBeGreaterThan(1);
		expect(segments.join('')).toBe(title);
	});

	it('英語と日本語が混ざっていても欠けない', () => {
		const title =
			'Astro で Warning ReactDOMServer.renderToStaticNodeStream() is deprecated. が出るようになった原因と対応';
		expect(segmentTitle(title).join('')).toBe(title);
		expect(segmentTitle(title)).toContain('ReactDOMServer.renderToStaticNodeStream() ');
	});
});
