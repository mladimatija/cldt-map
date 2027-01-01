/**
 * Downloads the trail GPX (NEXT_PUBLIC_GPX_URL) into public/data/trail.gpx
 * (gitignored) so the deployed site serves it as a static file from the CDN.
 * Runs as part of the npm "prebuild" hook; `npm run fetch-gpx` runs it alone.
 *
 * Why: the file is about 13 MB and its host sends no CORS headers, so the app
 * used to load it through the /api/proxy route. A serverless function that has
 * to buffer the whole file before it answers runs into the platform's time and
 * size limits; a static file has neither, is compressed by the CDN (to about a
 * tenth) and does not depend on the source host being up when a hiker opens
 * the map. The app tries the static copy first and falls back to the proxy
 * (src/lib/gpx-cache.ts), so a build without the copy still works where the
 * proxy does (local development).
 *
 * NEXT_PUBLIC_GPX_URL is inlined into the client at build time anyway, so a
 * new GPX has always needed a rebuild; the copy is taken in the same build.
 *
 * Beside the GPX it writes public/data/trail.bin, a compact exact copy of the
 * track that the app loads in place of the GPX (see writeCompactTrail).
 *
 * Outcomes:
 *  - URL not set (CI builds, forks): nothing to do, exit 0.
 *  - Downloaded and looks like a GPX track: written, exit 0.
 *  - Download failed: on a deploy build (Netlify, or TRAIL_GPX_REQUIRED=1) exit 1,
 *    so a site without its trail is never published and the previous deploy
 *    stays live. Elsewhere a warning; a copy from an earlier build is kept.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/** Same ceiling as the proxy route and well above the parser's own limit check. */
const MAX_BYTES = 25 * 1024 * 1024;
const ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 120_000;
const RETRY_DELAY_MS = 5_000;

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outPath = path.join(projectRoot, 'public', 'data', 'trail.gpx');
const tmpPath = `${outPath}.tmp`;
/** The compact copy the app loads first: see writeCompactTrail. */
const binPath = path.join(projectRoot, 'public', 'data', 'trail.bin');

const log = (message) => console.log(`[trail-gpx] ${message}`);
/** fetch() reports every network failure as "fetch failed"; the reason is in `cause`. */
const reason = (error) => {
	if (!(error instanceof Error)) return String(error);
	const cause = error.cause instanceof Error ? error.cause.message || error.cause.name : '';
	return cause ? `${error.message} (${cause})` : error.message;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function existingCopyBytes() {
	try {
		return statSync(outPath).size;
	} catch {
		return 0;
	}
}

/** A failure that another attempt cannot fix (the file is missing, or is not a trail GPX). */
class PermanentError extends Error {}

/** Downloads the URL, refusing bodies over the cap. */
async function download(url) {
	const response = await fetch(url, {
		headers: {
			Accept: 'application/gpx+xml, application/xml, text/xml, */*',
			'User-Agent': 'CLDT-Map-build/1.0 (+https://github.com/mladimatija/cldt-map)',
		},
		signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
	});
	if (!response.ok) {
		const message = `HTTP ${response.status}`;
		// 4xx is the server's final word, apart from "too early" and "too many".
		const permanent = response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status);
		throw permanent ? new PermanentError(message) : new Error(message);
	}
	const declared = Number(response.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > MAX_BYTES) {
		throw new PermanentError(`file is ${declared} bytes, over the limit`);
	}
	if (!response.body) throw new Error('empty response');

	const chunks = [];
	let total = 0;
	for await (const chunk of response.body) {
		total += chunk.length;
		if (total > MAX_BYTES) throw new PermanentError('file is over the size limit');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

/** The checks the app's own parser makes before it reads a GPX, plus "is a track at all". */
function assertLooksLikeTrailGpx(bytes) {
	const text = bytes.toString('utf8');
	if (/<!DOCTYPE/i.test(text)) throw new PermanentError('file contains a DOCTYPE, which the app refuses');
	if (!/<gpx[\s>]/.test(text.slice(0, 4096))) throw new PermanentError('file does not start like a GPX document');
	if (!/<trkpt\b/.test(text)) throw new PermanentError('file has no track points');
}

/** Digits after the decimal point in a number as the file writes it. */
function decimalsOf(text) {
	const match = /^-?\d+(?:\.(\d+))?$/.exec(text.trim());
	return match ? (match[1]?.length ?? 0) : -1;
}

/**
 * The track as the app reads it (src/lib/gpx-parser.ts, parseTrackPoints): the
 * points of the first <trk>, each with lat, lon and an optional <ele>. Kept as
 * the strings the file holds, so their precision can be told.
 */
function readTrackPoints(text) {
	const trk = /<trk[\s>][\s\S]*?<\/trk>/.exec(text);
	const scope = trk ? trk[0] : text;
	const points = [];
	const pointRe = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>|<trkpt\b([^>]*)\/>/g;
	let m;
	while ((m = pointRe.exec(scope)) !== null) {
		const attrs = m[1] ?? m[3] ?? '';
		const lat = /lat="([^"]+)"/.exec(attrs)?.[1];
		const lon = /lon="([^"]+)"/.exec(attrs)?.[1];
		if (lat === undefined || lon === undefined) continue;
		if (Number.isNaN(parseFloat(lat)) || Number.isNaN(parseFloat(lon))) continue;
		const eleText = /<ele>([^<]+)<\/ele>/.exec(m[2] ?? '')?.[1];
		const ele = eleText !== undefined && !Number.isNaN(parseFloat(eleText)) ? eleText : undefined;
		points.push({ lat, lon, ele });
	}
	return points;
}

/**
 * Writes public/data/trail.bin: the track's coordinates and heights as
 * integers, delta-encoded and gzipped. About a third of the GPX's size on the
 * wire, and the app reads it without parsing 13 MB of XML (src/lib/trail-binary.ts
 * has the reader and the layout). The GPX copy stays: it is what a hiker
 * downloads, and what the app falls back to.
 *
 * The encoding is exact or it is not written: every number must come back
 * bit for bit as parseFloat read it from the GPX, so distances in the app stay
 * the ones the data scripts compute from the same file. A file whose numbers do
 * not fit (more digits than an int32 holds, exponents) just gets no compact
 * copy. Returns a line for the build log.
 */
function writeCompactTrail(gpxBytes) {
	const points = readTrackPoints(gpxBytes.toString('utf8'));
	if (points.length < 2) return 'no compact copy: fewer than two track points';

	let coordDecimals = 0;
	let eleDecimals = 0;
	let hasElevation = false;
	for (const p of points) {
		const latD = decimalsOf(p.lat);
		const lonD = decimalsOf(p.lon);
		if (latD < 0 || lonD < 0) return 'no compact copy: a coordinate is not a plain decimal';
		coordDecimals = Math.max(coordDecimals, latD, lonD);
		if (p.ele !== undefined) {
			const eleD = decimalsOf(p.ele);
			if (eleD < 0) return 'no compact copy: a height is not a plain decimal';
			eleDecimals = Math.max(eleDecimals, eleD);
			hasElevation = true;
		}
	}
	// 180 * 10^7 still fits an int32; heights to the millimetre do with room to spare.
	if (coordDecimals > 7 || eleDecimals > 3) return 'no compact copy: more precision than the format holds';

	const coordScale = 10 ** coordDecimals;
	const eleScale = 10 ** eleDecimals;
	const n = points.length;
	const header = 12;
	const buffer = Buffer.alloc(header + n * 12);
	buffer.write('CLDT', 0, 'latin1');
	buffer.writeUInt8(1, 4);
	buffer.writeUInt8(coordDecimals, 5);
	buffer.writeUInt8(eleDecimals, 6);
	buffer.writeUInt8(hasElevation ? 1 : 0, 7);
	buffer.writeUInt32LE(n, 8);

	const INT32_MAX = 2 ** 31 - 1;
	let prevLat = 0;
	let prevLon = 0;
	let prevEle = 0;
	for (let i = 0; i < n; i++) {
		const p = points[i];
		const latValue = parseFloat(p.lat);
		const lonValue = parseFloat(p.lon);
		const eleValue = p.ele !== undefined ? parseFloat(p.ele) : 0;
		const lat = Math.round(latValue * coordScale);
		const lon = Math.round(lonValue * coordScale);
		const ele = Math.round(eleValue * eleScale);
		// What the reader computes must be the very double the GPX parser produced.
		if (lat / coordScale !== latValue || lon / coordScale !== lonValue || ele / eleScale !== eleValue) {
			return 'no compact copy: a value does not survive the encoding exactly';
		}
		const dLat = lat - prevLat;
		const dLon = lon - prevLon;
		const dEle = ele - prevEle;
		if (Math.abs(dLat) > INT32_MAX || Math.abs(dLon) > INT32_MAX || Math.abs(dEle) > INT32_MAX) {
			return 'no compact copy: a value is out of range';
		}
		buffer.writeInt32LE(dLat, header + i * 4);
		buffer.writeInt32LE(dLon, header + n * 4 + i * 4);
		buffer.writeInt32LE(dEle, header + n * 8 + i * 4);
		prevLat = lat;
		prevLon = lon;
		prevEle = ele;
	}

	const packed = gzipSync(buffer, { level: 9 });
	const binTmp = `${binPath}.tmp`;
	writeFileSync(binTmp, packed);
	renameSync(binTmp, binPath);
	return `compact copy: ${n} points, ${(packed.length / 1024).toFixed(0)} KB in public/data/trail.bin`;
}

/** The compact copy for whatever GPX copy is on disk; never fails the build,
 *  because the app reads the GPX when there is none. A stale compact copy is
 *  removed so it cannot outlive the GPX it was made from. */
function refreshCompactTrail(gpxBytes) {
	try {
		const result = writeCompactTrail(gpxBytes);
		if (result.startsWith('no compact copy')) rmSync(binPath, { force: true });
		log(result);
	} catch (error) {
		rmSync(binPath, { force: true });
		rmSync(`${binPath}.tmp`, { force: true });
		log(`no compact copy: ${reason(error)}`);
	}
}

async function main() {
	const url = process.env.NEXT_PUBLIC_GPX_URL?.trim();
	if (!url) {
		log('NEXT_PUBLIC_GPX_URL is not set: no static copy made (the app will use the proxy).');
		return;
	}
	let parsed;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error('NEXT_PUBLIC_GPX_URL is not a valid URL');
	}
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		throw new Error('NEXT_PUBLIC_GPX_URL must be http or https');
	}

	let lastError;
	for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
		try {
			const bytes = await download(url);
			assertLooksLikeTrailGpx(bytes);
			mkdirSync(path.dirname(outPath), { recursive: true });
			// Written beside the target and renamed, so a build that is interrupted
			// never leaves half a file where the app would fetch it.
			writeFileSync(tmpPath, bytes);
			renameSync(tmpPath, outPath);
			log(`saved ${(bytes.length / 1024 / 1024).toFixed(1)} MB to public/data/trail.gpx`);
			refreshCompactTrail(bytes);
			return;
		} catch (error) {
			lastError = error;
			rmSync(tmpPath, { force: true });
			log(`attempt ${attempt} of ${ATTEMPTS} failed: ${reason(error)}`);
			if (error instanceof PermanentError) break;
			if (attempt < ATTEMPTS) await sleep(RETRY_DELAY_MS);
		}
	}

	const required = process.env.NETLIFY === 'true' || process.env.TRAIL_GPX_REQUIRED === '1';
	if (required) {
		throw new Error(
			`could not download the trail GPX (${reason(lastError)}); ` + 'refusing to build a deploy without it',
		);
	}
	const kept = existingCopyBytes();
	// The earlier GPX copy may predate the compact format, or have lost its pair.
	if (kept > 0) refreshCompactTrail(readFileSync(outPath));
	log(
		kept > 0
			? 'download failed; keeping the copy from an earlier build.'
			: 'download failed and there is no earlier copy: the app will use the proxy.',
	);
}

main().catch((error) => {
	console.error(`[trail-gpx] ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
});
