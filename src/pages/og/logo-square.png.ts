import type { APIRoute } from 'astro';
import { renderSquareLogo } from '../../shared/og/render';

/** X の summary カード（小さい正方形）用。 */
export const GET: APIRoute = async () => {
	const png = await renderSquareLogo(512);
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
