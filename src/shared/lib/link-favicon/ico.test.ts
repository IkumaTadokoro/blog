import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { decodeIco } from './ico';

const buildIco = (bgra: [number, number, number, number]): Buffer => {
	const header = Buffer.alloc(6);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(1, 4);
	const entry = Buffer.alloc(16);
	entry[0] = 1;
	entry[1] = 1;
	entry.writeUInt16LE(1, 4);
	entry.writeUInt16LE(32, 6);
	entry.writeUInt32LE(48, 8);
	entry.writeUInt32LE(22, 12);
	const dib = Buffer.alloc(48);
	dib.writeUInt32LE(40, 0);
	dib.writeInt32LE(1, 4);
	dib.writeInt32LE(2, 8);
	dib.writeUInt16LE(1, 12);
	dib.writeUInt16LE(32, 14);
	dib[40] = bgra[0];
	dib[41] = bgra[1];
	dib[42] = bgra[2];
	dib[43] = bgra[3];
	return Buffer.concat([header, entry, dib]);
};

describe('decodeIco', () => {
	it('decodes a 32-bit DIB icon to raw RGBA', async () => {
		const decoded = decodeIco(buildIco([0, 0, 255, 255]));
		expect(decoded?.kind).toBe('raw');
		if (decoded?.kind !== 'raw') return;
		expect(decoded.width).toBe(1);
		expect(decoded.height).toBe(1);
		expect([...decoded.rgba]).toEqual([255, 0, 0, 255]);

		const png = await sharp(decoded.rgba, {
			raw: { width: 1, height: 1, channels: 4 },
		})
			.png()
			.toBuffer();
		expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
	});

	it('returns null for a non-icon buffer', () => {
		expect(decodeIco(Buffer.from('<html></html>'))).toBeNull();
	});
});
