/**
 * 全角の始め括弧は、グリフが em の右寄りに描かれていて左側に空きがある。
 * 行頭に来たときはこの空きを削り、他の文字と左端を揃える。
 * 値は MOBO SemiBold のグリフの左端（em 単位）。
 */
const OPENING_BRACKET_BEARING: Readonly<Record<string, number>> = {
	'【': 0.664,
	'「': 0.646,
	'『': 0.6,
	'（': 0.681,
	'〔': 0.704,
	'［': 0.712,
	'｛': 0.695,
	'〈': 0.578,
	'《': 0.525,
};

/** 行頭で削る左側の空き（em）。始め括弧で始まらなければ 0。 */
export function leadingBracketBearing(segment: string): number {
	return OPENING_BRACKET_BEARING[segment.charAt(0)] ?? 0;
}
