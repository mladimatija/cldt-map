'use client';

import localforage from 'localforage';
import { NetworkError } from '@/lib/errors';
import { clearComputedTrails } from './trail-compute-cache';

// Configure localforage
localforage.config({
	name: 'cldt-map',
	storeName: 'gpx-cache',
});

const GPX_FETCH_TIMEOUT_MS = 90000; // proxy upstream (60s) + transfer for large GPX
const GPX_CACHE_KEY = 'gpx-data';

interface CachedGPX {
	data: string;
	version: string;
	timestamp: number;
}

interface GPXResult {
	data: string;
	source: 'network' | 'cache' | 'error';
	status: 'success' | 'fallback' | 'error';
	message?: string;
	timestamp?: number;
	version?: string;
}

function isOnline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine;
}

/**
 * Fetch URL as text with timeout. Throws NetworkError on failure or non-ok response.
 */
async function fetchText(url: string, timeoutMs: number): Promise<string> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(url, {
			signal: controller.signal,
			headers: { Accept: 'application/xml, text/xml, */*' },
		});
		clearTimeout(timeoutId);
		if (!response.ok) {
			throw new NetworkError(`HTTP error ${response.status}: ${response.statusText}`);
		}
		return await response.text();
	} catch (err) {
		clearTimeout(timeoutId);
		if (err instanceof NetworkError) throw err;
		if (err instanceof Error) {
			if (err.name === 'AbortError') {
				throw new NetworkError('Request timed out');
			}
			throw new NetworkError(err.message);
		}
		throw new NetworkError('Failed to fetch data');
	}
}

/** Where the build puts its copy of the trail GPX (scripts/fetch-trail-gpx.mjs). */
const STATIC_GPX_PATH = '/data/trail.gpx';

/** A missing static file can come back as an HTML page (a 404 body, or a host
 *  that answers every unknown path with its app shell): only a GPX document
 *  counts as having found it. */
function looksLikeGpx(text: string): boolean {
	return /<gpx[\s>]/.test(text.slice(0, 4096));
}

/**
 * Downloads the trail GPX: the static copy made at build time first, then the
 * proxy to the source URL.
 *
 * The static copy is the normal path on a deployed site. It comes from the CDN
 * compressed and cannot hit a serverless function's time or size limits, which
 * the proxy can with a file this size (it has to hold the whole GPX before it
 * answers). The proxy remains for builds made without the copy, which is the
 * usual case in local development. The cache version rides along as a query so
 * a bumped version is never answered from an HTTP cache of the old file.
 */
async function fetchTrailGpx(gpxUrl: string, cacheVersion: string): Promise<string> {
	try {
		const data = await fetchText(`${STATIC_GPX_PATH}?v=${encodeURIComponent(cacheVersion)}`, GPX_FETCH_TIMEOUT_MS);
		if (looksLikeGpx(data)) return data;
	} catch {
		// No static copy in this build (or it could not be fetched): the proxy is next.
	}

	const proxyBase =
		process.env.NEXT_PUBLIC_CORS_PROXY ??
		(typeof window !== 'undefined' ? `${window.location.origin}/api/proxy?url=` : '/api/proxy?url=');
	return fetchText(`${proxyBase}${encodeURIComponent(gpxUrl)}`, GPX_FETCH_TIMEOUT_MS);
}

/**
 * Fetches GPX data with caching support and fallback mechanisms.
 * Uses navigator.onLine for offline detection and fetch() for the request.
 *
 * Single-flight: concurrent callers share one in-flight request, so two
 * overlapping calls cannot interleave their cache writes (e.g., a fallback
 * re-write clobbering a fresh network write). With `refresh`, a current cache
 * is not enough: the network is tried first and the cache is the fallback.
 */
export async function fetchGPXWithCache({ refresh = false }: { refresh?: boolean } = {}): Promise<GPXResult> {
	if (inFlightGpxFetch) return inFlightGpxFetch;
	inFlightGpxFetch = doFetchGPXWithCache(refresh).finally(() => {
		inFlightGpxFetch = null;
	});
	return inFlightGpxFetch;
}

let inFlightGpxFetch: Promise<GPXResult> | null = null;

async function doFetchGPXWithCache(refresh: boolean): Promise<GPXResult> {
	const gpxUrl = process.env.NEXT_PUBLIC_GPX_URL;

	if (!gpxUrl) {
		return {
			data: '',
			source: 'error',
			status: 'error',
			message: 'GPX URL is not configured.',
		};
	}

	const cacheVersion = process.env.NEXT_PUBLIC_CACHE_VERSION || '1';

	try {
		const cachedData = await localforage.getItem<CachedGPX>(GPX_CACHE_KEY);

		if (!refresh && cachedData?.version === cacheVersion) {
			return {
				data: cachedData.data,
				source: 'cache',
				status: 'success',
				timestamp: cachedData.timestamp,
				version: cachedData.version,
			};
		}

		if (!isOnline()) {
			if (!cachedData) {
				return {
					data: '',
					source: 'error',
					status: 'error',
					message: 'Offline and no cached data available.',
				};
			}
			return {
				data: cachedData.data,
				source: 'cache',
				status: 'fallback',
				message: 'Using outdated cache because device is offline.',
				timestamp: cachedData.timestamp,
				version: cachedData.version,
			};
		}

		try {
			const data = await fetchTrailGpx(gpxUrl, cacheVersion);

			const newCache: CachedGPX = {
				data,
				version: cacheVersion,
				timestamp: Date.now(),
			};
			await localforage.setItem(GPX_CACHE_KEY, newCache);

			return {
				data,
				source: 'network',
				status: 'success',
				timestamp: newCache.timestamp,
				version: cacheVersion,
			};
		} catch (proxyError) {
			console.error('Error fetching GPX:', proxyError);

			if (cachedData) {
				return {
					data: cachedData.data,
					source: 'cache',
					status: 'fallback',
					message: 'Download failed, using cached data.',
					timestamp: cachedData.timestamp,
					version: cachedData.version,
				};
			}

			throw proxyError;
		}
	} catch (error) {
		return {
			data: '',
			source: 'error',
			status: 'error',
			message:
				error instanceof NetworkError
					? error.message
					: error instanceof Error
						? error.message
						: 'Unknown error fetching GPX data',
		};
	}
}

/**
 * Retry after a failed trail load: drops what the device holds of the trail
 * (the computed dataset and any GPX copy), so the retry reads everything from
 * the network again. A load only fails when those copies could not produce a
 * trail, so nothing usable is lost.
 */
export async function resetTrailCaches(): Promise<void> {
	await clearComputedTrails();
	await dropCachedGpx();
}

/** Removes the GPX text kept in IndexedDB (best-effort). The trail itself is
 *  kept as the computed dataset (trail-compute-cache.ts); see trail-loader.ts
 *  for when the text has no reader left. */
export async function dropCachedGpx(): Promise<void> {
	try {
		await localforage.removeItem(GPX_CACHE_KEY);
	} catch {
		// best-effort: a leftover copy costs storage, nothing else
	}
}

let inFlightGpxText: Promise<string | null> | null = null;

/**
 * The trail's GPX text, for handing the official file to the hiker (download,
 * save for an offline app). Fetched when asked for and not kept: the map does
 * not need it, and holding 13 MB of text in memory or IndexedDB for a download
 * most sessions never make is waste. From the network (static copy, then the
 * proxy), else the copy an older version left in IndexedDB. Null when neither
 * is available (offline on a fresh install): callers then write a GPX from the
 * loaded points, which carry the same coordinates and heights.
 */
export function loadTrailGpxText(): Promise<string | null> {
	inFlightGpxText ??= readTrailGpxText().finally(() => {
		inFlightGpxText = null;
	});
	return inFlightGpxText;
}

async function readTrailGpxText(): Promise<string | null> {
	const gpxUrl = process.env.NEXT_PUBLIC_GPX_URL;
	const cacheVersion = process.env.NEXT_PUBLIC_CACHE_VERSION || '1';
	if (gpxUrl && isOnline()) {
		try {
			return await fetchTrailGpx(gpxUrl, cacheVersion);
		} catch {
			// the kept copy is next
		}
	}
	try {
		const cached = await localforage.getItem<CachedGPX>(GPX_CACHE_KEY);
		return cached?.data || null;
	} catch {
		return null;
	}
}
