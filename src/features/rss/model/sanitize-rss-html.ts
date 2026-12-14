import sanitizeHtml from 'sanitize-html';

const FAVICON_SRC = '/link-favicons/';

/** Article HTML for RSS. Favicons are local build assets and are omitted from the feed. */
export const sanitizeRssHtml = (html: string): string => {
	return sanitizeHtml(html, {
		allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img'],
		exclusiveFilter: (frame) => {
			if (frame.tag !== 'img') return false;
			const src = frame.attribs?.src ?? '';
			return src.includes(FAVICON_SRC);
		},
	});
};
