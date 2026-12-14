export const OG_COLORS = {
	background: '#1a1d1b',
	foreground: '#e6e4df',
	muted: '#aba89f',
	line: 'rgba(230, 228, 223, 0.2)',
} as const;

export const OG_SIZE = { width: 1200, height: 630 } as const;

/** SITE.title と同じ値。astro 外（node 直実行・テスト）でも読めるよう import.meta.env に依存させない。 */
export const OG_SITE_NAME = 'ikuma-t.com';
