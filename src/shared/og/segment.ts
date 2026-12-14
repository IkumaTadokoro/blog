import { loadDefaultJapaneseParser } from 'budoux';

const parser = loadDefaultJapaneseParser();
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;

/**
 * タイトルを「それ以上折り返さない塊」に分ける。
 * 英単語は空白で、日本語は BudouX で文節ごとに切る。空白は直前の塊に付ける。
 */
export function segmentTitle(title: string): Array<string> {
	const segments: Array<string> = [];
	for (const word of title.trim().split(/(?<= )/)) {
		const trailing = word.match(/ +$/)?.[0] ?? '';
		const body = word.slice(0, word.length - trailing.length);
		if (body === '') continue;
		const parts = CJK.test(body) ? parser.parse(body) : [body];
		for (const [i, part] of parts.entries()) {
			segments.push(i === parts.length - 1 ? part + trailing : part);
		}
	}
	return segments;
}
