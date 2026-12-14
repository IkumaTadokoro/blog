import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { decodeIco } from './ico';

export type NormalizedIcon = {
	body: Buffer;
	ext: 'png' | 'svg';
};

const SVG_LIMIT = 80_000;

export const normalizeIcon = async (
	bytes: Buffer,
	mime: string,
	sourceUrl: string,
): Promise<NormalizedIcon | null> => {
	if (bytes.length === 0) return null;

	const head = bytes.subarray(0, 256).toString('utf8');
	const path = sourceUrl.toLowerCase().split('?')[0] ?? '';
	const svg = mime.includes('svg') || path.endsWith('.svg') || /<svg[\s>]/i.test(head);
	if (svg) {
		const text = bytes.toString('utf8').trim();
		if (!isSafeSvg(text)) return null;
		return { body: Buffer.from(text), ext: 'svg' };
	}

	if (isProbablyHtml(bytes)) return null;

	const decodedIco = isIco(bytes) ? decodeIco(bytes) : null;
	if (isIco(bytes) && !decodedIco) return null;
	if (decodedIco?.kind === 'png') bytes = decodedIco.body;

	try {
		const input =
			decodedIco?.kind === 'raw'
				? sharp(decodedIco.rgba, {
						raw: {
							width: decodedIco.width,
							height: decodedIco.height,
							channels: 4,
						},
					})
				: sharp(bytes, {
						failOn: 'none',
						pages: 1,
						limitInputPixels: 8_000_000,
						density: 192,
						animated: false,
					});
		const png = await input
			.resize(32, 32, {
				fit: 'contain',
				background: { r: 0, g: 0, b: 0, alpha: 0 },
				withoutEnlargement: true,
			})
			.png({ compressionLevel: 9 })
			.toBuffer();
		if (png.length < 40) return null;
		return { body: png, ext: 'png' };
	} catch {
		return null;
	}
};

export const iconContentHash = (body: Buffer): string => {
	return createHash('sha256').update(body).digest('hex').slice(0, 16);
};

export const isSafeSvg = (text: string): boolean => {
	const source = text.trim();
	if (source.length === 0 || source.length > SVG_LIMIT) return false;
	if (!/^<\?xml[\s\S]*?<svg[\s>]/i.test(source) && !/^<svg[\s>]/i.test(source))
		return false;
	if (
		/<script|foreignObject|<\?xml-stylesheet|<!ENTITY|javascript:|on[a-z]+\s*=|<iframe|<embed|<object/i.test(
			source,
		)
	) {
		return false;
	}
	if (/\shref\s*=\s*["'](?!#)/i.test(source)) return false;
	return true;
};

const isIco = (bytes: Buffer): boolean => {
	return bytes.length >= 4 && bytes.readUInt16LE(0) === 0 && bytes.readUInt16LE(2) === 1;
};

const isProbablyHtml = (bytes: Uint8Array): boolean => {
	const text = Buffer.from(bytes.subarray(0, 80))
		.toString('utf8')
		.trimStart()
		.toLowerCase();
	return (
		text.startsWith('<!doctype') ||
		text.startsWith('<html') ||
		text.startsWith('<head') ||
		text.startsWith('<body')
	);
};
