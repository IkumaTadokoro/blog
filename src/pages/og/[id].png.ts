import type { APIRoute, GetStaticPaths } from 'astro';
import { listBlog } from '../../entities/blog/api';
import { renderArticleOg } from '../../shared/og/render';

export const getStaticPaths = (async () => {
	const entries = await listBlog();
	return entries.map((entry) => ({
		params: { id: entry.id },
		props: { title: entry.data.title },
	}));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
	const png = await renderArticleOg(props.title as string);
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
