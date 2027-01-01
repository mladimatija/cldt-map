/**
 * Reader for the compact trail file the build writes beside the GPX
 * (scripts/fetch-trail-gpx.mjs, public/data/trail.bin).
 *
 * Layout, little-endian, after gunzip:
 *   0   4 bytes  "CLDT"
 *   4   u8       format version (1)
 *   5   u8       decimals of the coordinates
 *   6   u8       decimals of the heights
 *   7   u8       1 when the track carries heights
 *   8   u32      number of points n
 *   12  int32[n] latitude, as differences from the point before (the first from 0)
 *       int32[n] longitude, likewise
 *       int32[n] height, likewise (all zero without heights)
 * Every value is the GPX's number times 10^decimals, so dividing gives back
 * the exact double the GPX parser produces: the build refuses to write a file
 * for which that does not hold.
 */

const MAGIC = [0x43, 0x4c, 0x44, 0x54]; // "CLDT"
const HEADER_BYTES = 12;
const FORMAT_VERSION = 1;
/** Served under this path; `v` carries the cache version past HTTP caches. */
const TRAIL_BINARY_PATH = '/data/trail.bin';
const FETCH_TIMEOUT_MS = 30_000;
/** Far above the real file (about 2 MB unpacked); a guard against a wrong file. */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;

export interface TrailTrack {
	lat: Float64Array;
	lng: Float64Array;
	/** Zero where the track has no height, as the GPX path treats a missing <ele>. */
	ele: Float64Array;
	hasElevation: boolean;
}

/** Decodes an unpacked trail file. Throws when the bytes are not one. */
export function decodeTrailBinary(buffer: ArrayBuffer): TrailTrack {
	if (buffer.byteLength < HEADER_BYTES) throw new Error('trail file is too short');
	const view = new DataView(buffer);
	for (let i = 0; i < MAGIC.length; i++) {
		if (view.getUint8(i) !== MAGIC[i]) throw new Error('not a trail file');
	}
	if (view.getUint8(4) !== FORMAT_VERSION) throw new Error('unknown trail file version');
	const coordScale = 10 ** view.getUint8(5);
	const eleScale = 10 ** view.getUint8(6);
	const hasElevation = view.getUint8(7) === 1;
	const count = view.getUint32(8, true);
	if (count === 0 || buffer.byteLength !== HEADER_BYTES + count * 12) throw new Error('trail file is damaged');

	const lat = new Float64Array(count);
	const lng = new Float64Array(count);
	const ele = new Float64Array(count);
	const lngOffset = HEADER_BYTES + count * 4;
	const eleOffset = HEADER_BYTES + count * 8;
	let latSum = 0;
	let lngSum = 0;
	let eleSum = 0;
	for (let i = 0; i < count; i++) {
		latSum += view.getInt32(HEADER_BYTES + i * 4, true);
		lngSum += view.getInt32(lngOffset + i * 4, true);
		eleSum += view.getInt32(eleOffset + i * 4, true);
		lat[i] = latSum / coordScale;
		lng[i] = lngSum / coordScale;
		ele[i] = eleSum / eleScale;
	}
	return { lat, lng, ele, hasElevation };
}

/** Whether the bytes start with the gzip signature. */
function isGzip(buffer: ArrayBuffer): boolean {
	if (buffer.byteLength < 2) return false;
	const head = new Uint8Array(buffer, 0, 2);
	return head[0] === 0x1f && head[1] === 0x8b;
}

/**
 * Downloads and unpacks the compact trail file. Null whenever that is not
 * possible (no such file in this build, offline, a browser without
 * DecompressionStream, a wrong or damaged file): the caller then loads the GPX.
 */
export async function fetchTrailBinary(cacheVersion: string): Promise<ArrayBuffer | null> {
	if (typeof fetch !== 'function') return null;
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		const response = await fetch(`${TRAIL_BINARY_PATH}?v=${encodeURIComponent(cacheVersion)}`, {
			signal: controller.signal,
		});
		if (!response.ok) return null;
		let buffer = await response.arrayBuffer();
		// The file is gzipped by the build. A server that already unpacked it for
		// the browser (Content-Encoding) hands over the plain bytes instead.
		if (isGzip(buffer)) {
			if (typeof DecompressionStream === 'undefined') return null;
			const unpacked = new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')));
			buffer = await unpacked.arrayBuffer();
		}
		if (buffer.byteLength < HEADER_BYTES || buffer.byteLength > MAX_UNPACKED_BYTES) return null;
		const head = new Uint8Array(buffer, 0, MAGIC.length);
		return MAGIC.every((byte, i) => head[i] === byte) ? buffer : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timeoutId);
	}
}
