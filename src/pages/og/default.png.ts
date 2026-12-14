import type { APIRoute } from 'astro';
import { renderSiteOg } from '../../shared/og/render';

export const GET: APIRoute = async () => {
	const png = await renderSiteOg();
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
