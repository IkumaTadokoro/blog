export const DEFAULT_OG_IMAGE_PATH = '/og/default.png';
export const SQUARE_LOGO_IMAGE_PATH = '/og/logo-square.png';

export function articleOgImagePath(id: string): string {
	return `/og/${id}.png`;
}
