import localforage from 'localforage';
import { MAX_GPX_BYTES, parseGpx, type ParsedTrack, type TrackPoint } from './gpx-parser';
import type { ImportedTrack, TrackStats } from './store/types';
import { haversineDistanceM as haversineM } from './haversine';
import { looksLikeFit, parseFitTrack } from './fit-import';
import { buildSpatialGrid, type SpatialGrid } from './spatial-grid';
import { boundsOf, toLeafletBounds } from './geo-bounds';
import { withoutGpsJumps } from './track-clean';
import { simplifyTrackPoints } from './track-simplify';
import { movingStats, type MovingStats } from './track-timing';

const importedTracksStore = localforage.createInstance({
	name: 'cldt-map',
	storeName: 'imported-tracks',
});

const TRACK_COLOR_PALETTE = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6'];

// FNV-1a 32-bit: sufficient for content-addressable deduplication of user-local files
function fnv1aHash(str: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = (h * 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
}

/** The same hash over raw bytes, for binary recordings. */
function fnv1aHashBytes(bytes: Uint8Array): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < bytes.length; i++) {
		h ^= bytes[i];
		h = (h * 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
}

function isValidImportedTrack(value: unknown): value is ImportedTrack {
	if (!value || typeof value !== 'object') return false;
	const t = value as Record<string, unknown>;
	return (
		typeof t.id === 'string' &&
		t.id.length > 0 &&
		typeof t.name === 'string' &&
		Array.isArray(t.points) &&
		typeof t.importedAt === 'number' &&
		isFinite(t.importedAt) &&
		typeof t.color === 'string'
	);
}

/** Moving time and stops of the full recording, kept with the stored track
 *  because the simplified points can no longer show a rest on a straight
 *  stretch. Undefined when the recording carries no usable timestamps. */
function recordedTiming(points: readonly TrackPoint[]): MovingStats | undefined {
	let timedCount = 0;
	for (const p of points) if (p.time instanceof Date) timedCount++;
	return timedCount >= 2 ? movingStats(points) : undefined;
}

/** The stored timing when it is usable, else an estimate from the stored
 *  points (tracks imported before the timing was kept with the track). */
export function trackTiming(track: ImportedTrack): MovingStats {
	const t = track.timing;
	if (
		t &&
		typeof t.movingSec === 'number' &&
		Number.isFinite(t.movingSec) &&
		t.movingSec >= 0 &&
		typeof t.stopCount === 'number' &&
		Number.isFinite(t.stopCount) &&
		t.stopCount >= 0
	) {
		return t;
	}
	return movingStats(track.points);
}

async function saveImportedTrack(id: string, parsed: ParsedTrack, existingColorCount: number): Promise<ImportedTrack> {
	const existing = await importedTracksStore.getItem<ImportedTrack>(id);
	if (existing) return existing;

	// GPS jumps go first, so neither the stored line nor the timing carries them.
	const recorded = withoutGpsJumps(parsed.points).points;
	const track: ImportedTrack = {
		id,
		name: (parsed.name ?? 'Imported Track')
			.trim()
			.replace(/<[^>]*>/g, '')
			.slice(0, 255)
			.replace(/[\x00-\x1F]/g, ''),
		points: simplifyTrackPoints(recorded),
		timing: recordedTiming(recorded),
		importedAt: Date.now(),
		color: TRACK_COLOR_PALETTE[existingColorCount % TRACK_COLOR_PALETTE.length],
		visible: true,
	};
	await importedTracksStore.setItem(id, track);
	return track;
}

export type ImportTrackResult =
	| { status: 'ok'; track: ImportedTrack; isNew: boolean }
	| { status: 'empty' }
	| { status: 'tooLarge' }
	| { status: 'error' };

async function finishImport(
	id: string,
	parsed: ParsedTrack | undefined,
	existingTracks: readonly ImportedTrack[],
): Promise<ImportTrackResult> {
	if (!parsed || parsed.points.length === 0) return { status: 'empty' };
	const track = await saveImportedTrack(id, parsed, existingTracks.length);
	const isNew = !existingTracks.some((existing) => existing.id === track.id);
	return { status: 'ok', track, isNew };
}

/** Parse GPX XML and persist the first track. Dedupes by content hash. */
async function importGpxXmlAsTrack(xml: string, existingTracks: readonly ImportedTrack[]): Promise<ImportTrackResult> {
	// parseGpx refuses oversized documents itself; the check here keeps the
	// hash from running over one first.
	if (xml.length > MAX_GPX_BYTES) return { status: 'tooLarge' };
	try {
		return await finishImport(fnv1aHash(xml), parseGpx(xml).tracks[0], existingTracks);
	} catch (err) {
		const msg = err instanceof Error ? err.message : '';
		if (msg.includes('large')) return { status: 'tooLarge' };
		return { status: 'error' };
	}
}

/** Parse a FIT recording and persist its track. Dedupes by content hash. A
 *  FIT file names its sport profile at most ("Hike" on every recording), so
 *  the file name, which watches date, names the track. */
async function importFitBytesAsTrack(
	bytes: Uint8Array,
	fallbackName: string,
	existingTracks: readonly ImportedTrack[],
): Promise<ImportTrackResult> {
	if (bytes.length > MAX_GPX_BYTES) return { status: 'tooLarge' };
	try {
		const parsed = await parseFitTrack(bytes);
		return await finishImport(fnv1aHashBytes(bytes), { ...parsed, name: fallbackName || parsed.name }, existingTracks);
	} catch {
		return { status: 'error' };
	}
}

/** Read a recorded track file (GPX, or FIT as watches write them) and import
 *  its track. The format is told from the file's first bytes, not its name. */
export async function importTrackFile(
	file: File,
	existingTracks: readonly ImportedTrack[],
): Promise<ImportTrackResult> {
	try {
		const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
		if (looksLikeFit(head)) {
			if (file.size > MAX_GPX_BYTES) return { status: 'tooLarge' };
			const fallbackName = file.name.replace(/\.[^.]+$/, '');
			return await importFitBytesAsTrack(new Uint8Array(await file.arrayBuffer()), fallbackName, existingTracks);
		}
		return await importGpxXmlAsTrack(await file.text(), existingTracks);
	} catch {
		return { status: 'error' };
	}
}

/** File extensions the track import accepts, for file pickers and drops. */
export const TRACK_FILE_EXTENSIONS = ['.gpx', '.fit'] as const;

export function isTrackFileName(name: string): boolean {
	const lower = name.toLowerCase();
	return TRACK_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export async function loadImportedTracks(): Promise<ImportedTrack[]> {
	const keys = await importedTracksStore.keys();
	const results = await Promise.all(keys.map((k) => importedTracksStore.getItem<unknown>(k)));
	return results.filter(isValidImportedTrack).sort((a, b) => a.importedAt - b.importedAt);
}

export async function removeImportedTrack(id: string): Promise<void> {
	await importedTracksStore.removeItem(id);
}

/** Persists user-adjustable fields (color, visibility) for a stored track. */
export async function persistImportedTrackPatch(
	id: string,
	patch: Partial<Pick<ImportedTrack, 'color' | 'visible'>>,
): Promise<void> {
	const existing = await importedTracksStore.getItem<ImportedTrack>(id);
	if (!existing) return;
	await importedTracksStore.setItem(id, { ...existing, ...patch });
}

/** Stats memo, keyed by content-hash id + trail size. Track points are
 *  immutable after import (the id IS the content hash), so entries never go
 *  stale; the trail-size component invalidates if a different GPX loads. */
const statsCache = new Map<string, TrackStats>();

export function computeTrackStats(
	track: ImportedTrack,
	enhancedPoints: { lat: number; lng: number }[],
	sharedGrid?: SpatialGrid,
): TrackStats {
	const cacheKey = `${track.id}:${enhancedPoints.length}`;
	const cached = statsCache.get(cacheKey);
	if (cached) return cached;
	const stats = computeTrackStatsUncached(track, enhancedPoints, sharedGrid);
	statsCache.set(cacheKey, stats);
	return stats;
}

function computeTrackStatsUncached(
	track: ImportedTrack,
	enhancedPoints: { lat: number; lng: number }[],
	sharedGrid?: SpatialGrid,
): TrackStats {
	if (track.points.length === 0) {
		return {
			totalDistanceM: 0,
			totalElapsedSec: 0,
			totalMovingSec: 0,
			avgMovingPaceSecPerKm: 0,
			maxDeviationM: 0,
			coveragePercent: 0,
			elevationGainM: 0,
			elevationLossM: 0,
			stopCount: 0,
			movingEfficiencyPct: 0,
		};
	}

	const trackPoints = track.points;

	// Total walked distance
	let totalDistanceM = 0;
	for (let i = 1; i < trackPoints.length; i++) {
		totalDistanceM += haversineM(
			trackPoints[i - 1].lat,
			trackPoints[i - 1].lng,
			trackPoints[i].lat,
			trackPoints[i].lng,
		);
	}

	// Elapsed time runs from the first timed point to the last (both survive
	// simplification). Moving time and stops come from the full recording.
	let totalElapsedSec = 0;
	let totalMovingSec = 0;
	let stopCount = 0;
	let firstTimeMs: number | null = null;
	let lastTimeMs: number | null = null;
	for (const p of trackPoints) {
		if (!(p.time instanceof Date)) continue;
		const ms = p.time.getTime();
		if (firstTimeMs === null) firstTimeMs = ms;
		lastTimeMs = ms;
	}
	if (firstTimeMs !== null && lastTimeMs !== null && lastTimeMs > firstTimeMs) {
		totalElapsedSec = (lastTimeMs - firstTimeMs) / 1000;
		const timing = trackTiming(track);
		// Never more than the elapsed time, whatever a stored value says.
		totalMovingSec = Math.min(timing.movingSec, totalElapsedSec);
		stopCount = timing.stopCount;
	}

	const avgMovingPaceSecPerKm = totalDistanceM > 0 && totalMovingSec > 0 ? totalMovingSec / (totalDistanceM / 1000) : 0;
	const movingEfficiencyPct = totalElapsedSec > 0 && totalMovingSec > 0 ? (totalMovingSec / totalElapsedSec) * 100 : 0;

	// Cumulative ascent/descent with a 5 m hysteresis so GPS altitude noise does
	// not inflate the totals (a common failure mode of raw barometric/GPS tracks).
	let elevationGainM = 0;
	let elevationLossM = 0;
	const ELE_HYSTERESIS_M = 5;
	let refEle: number | null = null;
	for (const p of trackPoints) {
		if (typeof p.ele !== 'number') continue;
		if (refEle === null) {
			refEle = p.ele;
			continue;
		}
		const delta = p.ele - refEle;
		if (delta >= ELE_HYSTERESIS_M) {
			elevationGainM += delta;
			refEle = p.ele;
		} else if (delta <= -ELE_HYSTERESIS_M) {
			elevationLossM += -delta;
			refEle = p.ele;
		}
	}

	// Deviation and coverage are computed over the track RESAMPLED every 50 m,
	// not over the stored vertices: import-time simplification keeps few
	// vertices on straight stretches, which would starve both metrics (and
	// "covered" used to mean "% of the whole 2,220 km trail", a number that
	// rounds to 0 for any day hike). Coverage now answers the question a
	// hiker actually asks: what share of MY TRACK followed the official
	// route (within 25 m).
	let maxDeviationM = 0;
	let coveragePercent = 0;

	if (enhancedPoints.length > 0 && trackPoints.length > 0) {
		const grid = sharedGrid ?? buildSpatialGrid(enhancedPoints);
		let samples = 0;
		let onTrailSamples = 0;
		forEachResampledPoint(trackPoints, RESAMPLE_STEP_M, (lat, lng) => {
			const hit = grid.nearest(lat, lng);
			if (!hit) return;
			samples++;
			if (hit.distanceM > maxDeviationM) maxDeviationM = hit.distanceM;
			if (hit.distanceM <= 25) onTrailSamples++;
		});
		if (samples > 0) coveragePercent = (onTrailSamples / samples) * 100;
	}

	return {
		totalDistanceM,
		totalElapsedSec,
		totalMovingSec,
		avgMovingPaceSecPerKm,
		maxDeviationM,
		coveragePercent,
		elevationGainM,
		elevationLossM,
		stopCount,
		movingEfficiencyPct,
	};
}

/** Track bounding box as [[minLat, minLng], [maxLat, maxLng]], or null for
 *  empty tracks. Single numeric pass - feed straight into map.fitBounds. */
export function trackBounds(track: ImportedTrack): [[number, number], [number, number]] | null {
	const box = boundsOf(track.points);
	return box && toLeafletBounds(box);
}

/** Step used whenever a metric walks the track geometry. Import-time
 *  simplification keeps only shape vertices, so straight stretches carry
 *  almost no points - every gate (coverage 25 m, completion 50 m) must
 *  measure interpolated samples, never the sparse vertices. */
const RESAMPLE_STEP_M = 50;

/** Invokes cb for the first point and then every `stepM` meters along the
 *  track, interpolating linearly inside segments. */
export function forEachResampledPoint(
	points: readonly { lat: number; lng: number }[],
	stepM: number,
	cb: (lat: number, lng: number) => void,
): void {
	if (points.length === 0) return;
	cb(points[0].lat, points[0].lng);
	let carryM = 0;
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1];
		const b = points[i];
		const segM = haversineM(a.lat, a.lng, b.lat, b.lng);
		if (segM === 0) continue;
		let along = stepM - carryM;
		while (along <= segM) {
			const f = along / segM;
			cb(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f);
			along += stepM;
		}
		carryM = (carryM + segM) % stepM;
	}
}

/** Trail km positions (SOBO) where the RESAMPLED track runs within
 *  `maxOffTrailM` of the trail. Feed into intervalsFromKms for completion
 *  import; resampling is what lets a simplified track with two vertices on
 *  a 5 km on-trail straight still register the whole stretch. */
export function trackOnTrailKms(
	track: ImportedTrack,
	enhancedPoints: readonly { lat: number; lng: number; distanceFromStart: number }[],
	maxOffTrailM: number,
	sharedGrid?: SpatialGrid,
): number[] {
	if (enhancedPoints.length === 0 || track.points.length === 0) return [];
	const grid = sharedGrid ?? buildSpatialGrid(enhancedPoints);
	const kms: number[] = [];
	forEachResampledPoint(track.points, RESAMPLE_STEP_M, (lat, lng) => {
		const hit = grid.nearest(lat, lng);
		if (hit && hit.distanceM <= maxOffTrailM) {
			kms.push(enhancedPoints[hit.index].distanceFromStart / 1000);
		}
	});
	return kms;
}
