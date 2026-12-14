import type { RehypePlugins, RemarkPlugins } from '@astrojs/markdown-remark';
import { pluginLineNumbers } from '@expressive-code/plugin-line-numbers';
import expressiveCode from 'astro-expressive-code';
import type { Options as RehypeAutolinkHeadingsOptions } from 'rehype-autolink-headings';
import rehypeAutolinkHeadingsPlugin from 'rehype-autolink-headings';
import type { Options as RehypeExternalLinksOptions } from 'rehype-external-links';
import rehypeExternalLinksPlugin from 'rehype-external-links';
import rehypeSlugPlugin from 'rehype-slug';
import remarkDirective from 'remark-directive';
import { rehypeLinkFavicon } from './rehype-link-favicon';
import { remarkTips } from './remark-tips';

/*
 * @see https://expressive-code.com/
 */

const expressiveCodeOptions = {
	defaultProps: {
		// Long lines scroll inside the block. Wrapping made them look unhighlighted.
		wrap: false,
		showLineNumbers: false,
	},
	// Everforest is a muted forest palette. min-light/min-dark painted plain text
	// lavender on the charcoal surface, so tokens barely separated from the background.
	themes: ['everforest-light', 'everforest-dark'],
	// The header button owns the theme. Do not also follow prefers-color-scheme.
	useDarkModeMediaQuery: false,
	themeCssSelector: (theme) => {
		if (theme.type === 'light') {
			return `[data-theme='light']`;
		}

		return `[data-theme='dark']`;
	},
	plugins: [pluginLineNumbers()],
	styleOverrides: {
		borderRadius: '12px',
		borderWidth: '1px',
		borderColor: ['#5c635e', '#d0ccb4'],
		codeBackground: ['#3a3f3c', '#f5f4ef'],
		codeForeground: ['#e6e4df', '#1a1a1a'],
		codeFontFamily: 'var(--font-mono), ui-monospace, SFMono-Regular, Menlo, monospace',
		codeFontSize: '13px',
		codeFontWeight: '400',
		codeLineHeight: '21px',
		codePaddingBlock: '14px',
		codePaddingInline: '16px',
		gutterBorderWidth: '0px',
		uiFontFamily: 'var(--font-mono), ui-monospace, SFMono-Regular, Menlo, monospace',
		uiFontSize: '13px',
		uiPaddingBlock: '0px',
		frames: {
			shadowColor: 'transparent',
			frameBoxShadowCssValue: 'none',
			editorBackground: ['#3a3f3c', '#f5f4ef'],
			editorTabBarBackground: 'transparent',
			editorActiveTabBackground: 'transparent',
			editorActiveTabForeground: ['#aba89f', '#878787'],
			terminalBackground: ['#3a3f3c', '#f5f4ef'],
			terminalTitlebarBackground: 'transparent',
			terminalTitlebarForeground: ['#aba89f', '#878787'],
			tooltipSuccessBackground: '#5a7a32',
			tooltipSuccessForeground: '#ffffff',
		},
	},
} satisfies Parameters<typeof expressiveCode>[0];

export const expressiveCodePlugin = expressiveCode(expressiveCodeOptions);

export const remarkPlugins: RemarkPlugins = [remarkDirective, remarkTips];

export const rehypePlugins: RehypePlugins = [
	rehypeSlugPlugin,
	[
		rehypeAutolinkHeadingsPlugin,
		{ behavior: 'prepend' } satisfies RehypeAutolinkHeadingsOptions,
	],
	[
		rehypeExternalLinksPlugin,
		{
			target: '_blank',
			rel: ['noopener', 'noreferrer'],
		} satisfies RehypeExternalLinksOptions,
	],
	rehypeLinkFavicon as RehypePlugins[number],
];
