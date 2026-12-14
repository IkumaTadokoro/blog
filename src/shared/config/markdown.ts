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
		wrap: true,
		showLineNumbers: false,
	},
	themes: ['min-light', 'min-dark'],
	themeCssSelector: (theme) => {
		if (theme.type === 'light') {
			return `[data-theme='light']`;
		}

		return `[data-theme='dark']`;
	},
	plugins: [pluginLineNumbers()],
	styleOverrides: {
		borderRadius: '0px',
		borderWidth: '1px',
		borderColor: ['#5c635e', '#d0ccb4'],
		codeBackground: ['#3a3f3c', '#f5f4ef'],
		codeForeground: ['#e8e6e1', '#1a1a1a'],
		codeFontFamily: 'var(--font-mono), ui-monospace, SFMono-Regular, Menlo, monospace',
		codeFontSize: '13.09px',
		codeFontWeight: '400',
		codeLineHeight: '24px',
		codePaddingBlock: '16px',
		codePaddingInline: '24px',
		uiFontFamily: 'var(--font-sans), sans-serif',
		uiFontSize: '12px',
		uiPaddingBlock: '0.75em',
		frames: {
			shadowColor: 'transparent',
			frameBoxShadowCssValue: 'none',
			editorBackground: ['#3a3f3c', '#f5f4ef'],
			editorTabBarBackground: ['#3a3f3c', '#f5f4ef'],
			editorActiveTabBackground: ['#3a3f3c', '#f5f4ef'],
			terminalBackground: ['#3a3f3c', '#f5f4ef'],
			terminalTitlebarBackground: ['#222623', '#eeeee8'],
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
