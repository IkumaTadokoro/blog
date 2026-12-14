export type DecodedIco =
	| { kind: 'png'; body: Buffer }
	| { kind: 'raw'; rgba: Buffer; width: number; height: number };

/**
 * Pick the image closest to 32px from an ICO.
 * Modern ICOs embed PNG; older ones store a BMP DIB, which sharp cannot read.
 */
export const decodeIco = (buf: Buffer): DecodedIco | null => {
	if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1)
		return null;
	const count = buf.readUInt16LE(4);
	if (count < 1 || 6 + count * 16 > buf.length) return null;

	let best: { score: number; decoded: DecodedIco } | null = null;
	for (let index = 0; index < count; index += 1) {
		const entry = 6 + index * 16;
		const width = buf[entry] || 256;
		const height = buf[entry + 1] || 256;
		const size = buf.readUInt32LE(entry + 8);
		const offset = buf.readUInt32LE(entry + 12);
		if (size < 1 || offset < 0 || offset + size > buf.length) continue;
		const data = buf.subarray(offset, offset + size);
		const decoded = decodeImage(data, width, height);
		if (!decoded) continue;
		const score = Math.abs(width - 32);
		if (!best || score < best.score) best = { score, decoded };
	}
	return best?.decoded ?? null;
};

const decodeImage = (data: Buffer, width: number, height: number): DecodedIco | null => {
	if (
		data.length >= 8 &&
		data[0] === 0x89 &&
		data[1] === 0x50 &&
		data[2] === 0x4e &&
		data[3] === 0x47
	) {
		return { kind: 'png', body: Buffer.from(data) };
	}
	return decodeDib(data, width, height);
};

const decodeDib = (
	dib: Buffer,
	dirWidth: number,
	dirHeight: number,
): DecodedIco | null => {
	if (dib.length < 40) return null;
	const headerSize = dib.readUInt32LE(0);
	if (headerSize < 40 || headerSize > dib.length) return null;
	const bitCount = dib.readUInt16LE(14);
	const compression = dib.readUInt32LE(16);
	if (compression !== 0 || ![1, 4, 8, 24, 32].includes(bitCount)) return null;

	const storedHeight = dib.readInt32LE(8);
	const height = storedHeight > dirHeight ? Math.floor(storedHeight / 2) : dirHeight;
	const width = dib.readInt32LE(4) || dirWidth;
	if (width < 1 || height < 1 || width > 256 || height > 256) return null;

	const clrUsed = dib.readUInt32LE(32);
	const paletteCount = bitCount <= 8 ? clrUsed || 1 << bitCount : 0;
	const paletteOffset = headerSize;
	const xorOffset = headerSize + paletteCount * 4;
	const rowStride = Math.ceil((width * bitCount) / 32) * 4;
	if (xorOffset + rowStride * height > dib.length) return null;

	const rgba = Buffer.alloc(width * height * 4);
	for (let y = 0; y < height; y += 1) {
		const srcRow = xorOffset + (height - 1 - y) * rowStride;
		for (let x = 0; x < width; x += 1) {
			const [b, g, r, a] = pixelAt(dib, srcRow, x, bitCount, paletteOffset);
			const dest = (y * width + x) * 4;
			rgba[dest] = r ?? 0;
			rgba[dest + 1] = g ?? 0;
			rgba[dest + 2] = b ?? 0;
			rgba[dest + 3] = a ?? 255;
		}
	}

	const hasAlpha =
		bitCount === 32 && rgba.some((_, index) => index % 4 === 3 && rgba[index] !== 0);
	if (!hasAlpha) applyAndMask(dib, rgba, xorOffset + rowStride * height, width, height);
	return { kind: 'raw', rgba, width, height };
};

const pixelAt = (
	dib: Buffer,
	srcRow: number,
	x: number,
	bitCount: number,
	paletteOffset: number,
): [number, number, number, number] => {
	if (bitCount === 32 || bitCount === 24) {
		const src = srcRow + x * (bitCount / 8);
		return [
			dib[src] ?? 0,
			dib[src + 1] ?? 0,
			dib[src + 2] ?? 0,
			bitCount === 32 ? (dib[src + 3] ?? 0) : 255,
		];
	}

	const pixelsPerByte = 8 / bitCount;
	const byte = dib[srcRow + Math.floor(x / pixelsPerByte)] ?? 0;
	const shift = (pixelsPerByte - 1 - (x % pixelsPerByte)) * bitCount;
	const index = (byte >> shift) & ((1 << bitCount) - 1);
	const color = paletteOffset + index * 4;
	return [dib[color] ?? 0, dib[color + 1] ?? 0, dib[color + 2] ?? 0, 255];
};

const applyAndMask = (
	dib: Buffer,
	rgba: Buffer,
	maskOffset: number,
	width: number,
	height: number,
): void => {
	const stride = Math.ceil(width / 32) * 4;
	if (maskOffset + stride * height > dib.length) return;
	for (let y = 0; y < height; y += 1) {
		const srcRow = maskOffset + (height - 1 - y) * stride;
		for (let x = 0; x < width; x += 1) {
			const transparent = ((dib[srcRow + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
			rgba[(y * width + x) * 4 + 3] = transparent ? 0 : 255;
		}
	}
};
