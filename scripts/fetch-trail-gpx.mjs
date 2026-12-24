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
 * Outcomes:
 *  - URL not set (CI builds, forks): nothing to do, exit 0.
 *  - Downloaded and looks like a GPX track: written, exit 0.
 *  - Download failed: on a deploy build (Netlify, or TRAIL_GPX_REQUIRED=1) exit 1,
 *    so a site without its trail is never published and the previous deploy
 *    stays live. Elsewhere a warning; a copy from an earlier build is kept.
 */
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
