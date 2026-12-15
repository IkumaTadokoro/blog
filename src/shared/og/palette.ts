/** デザイン A（ライト）。 */
export const OG_COLORS = {
	background: '#ffffff',
	foreground: '#1a1a1a',
	muted: '#6f6d66',
} as const;

export const OG_SIZE = { width: 1200, height: 630 } as const;

/** SITE.title と同じ値。astro 外（node 直実行・テスト）でも読めるよう import.meta.env に依存させない。 */
export const OG_SITE_NAME = 'ikuma-t.com';
