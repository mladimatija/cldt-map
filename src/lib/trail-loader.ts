'use client';

/**
 * Loads the trail dataset the map draws and measures on. Sources, in order:
 *
 *  1. The computed dataset kept from an earlier visit (IndexedDB, typed-array
 *     columns). No network and no computation: the normal repeat visit, and
 *     what the trail loads from offline.
 *  2. The compact trail file the build makes (about 0.5 MB on the wire),
 *     computed in the trail worker.
 *  3. The GPX (static copy, proxy, or the copy an older version kept in
 *     IndexedDB), parsed and computed in the worker. For builds without the
 *     compact file and browsers that cannot unpack it.
 *
 * Whatever 2 or 3 produce is stored for 1. Every source gives the same
 * dataset: the compact file holds the GPX's numbers exactly.
 */
import { dropCachedGpx, fetchGPXWithCache } from './gpx-cache';
import { fetchTrailBinary } from './trail-binary';
import { fromTrailColumns, toTrailColumns, type TrailColumns } from './trail-columns';
import { computeFromBinary, computeFromGpx, type ComputedTrailData } from './trail-compute';
import { computedTrailCacheKey, loadComputedTrail, saveComputedTrail } from './trail-compute-cache';
import { computeTrailColumnsInWorker, type TrailSource } from './trail-compute-client';

export type TrailLoadResult = { ok: true; data: ComputedTrailData } | { ok: false; message: string };

/** In the worker, or on the main thread when there is no worker or it fails:
 *  the same computation either way. Null when the source cannot be computed. */
async function computeColumns(source: TrailSource): Promise<TrailColumns | null> {
	try {
		return await computeTrailColumnsInWorker(source);
	} catch {
		// fall through to the main thread
	}
	try {
		return toTrailColumns('binary' in source ? computeFromBinary(source.binary) : computeFromGpx(source.gpxText));
	} catch {
		return null;
	}
}

export async function loadTrailDataset(): Promise<TrailLoadResult> {
	const version = process.env.NEXT_PUBLIC_CACHE_VERSION || '1';
	let key = computedTrailCacheKey(version);

	let columns = await loadComputedTrail(key);
	if (!columns) {
		let fromCompactFile = false;
		const binary = await fetchTrailBinary(version);
		if (binary) {
			columns = await computeColumns({ binary });
			fromCompactFile = columns !== null;
		}
		if (!columns) {
			const gpx = await fetchGPXWithCache();
			if (gpx.status === 'error') return { ok: false, message: gpx.message ?? 'Trail data could not be loaded' };
			// Offline with an outdated GPX copy: store the result under that copy's
			// version, so a later online visit still fetches the current one.
			key = computedTrailCacheKey(gpx.version);
			columns = await computeColumns({ gpxText: gpx.data });
			if (!columns) return { ok: false, message: 'Trail data could not be read' };
		}
		const computed = columns;
		// The GPX text an older version kept in IndexedDB (13 MB) has no reader
		// left once the dataset is stored and the compact file is what this build
		// loads from; without the compact file it stays, as the next source.
		void saveComputedTrail(key, computed).then((stored) => {
			if (stored && fromCompactFile) void dropCachedGpx();
		});
	}

	return { ok: true, data: fromTrailColumns(columns) };
}

/**
 * The trail's points for callers that run before (or without) the map having
 * loaded it: the demo walk and the test page's fake position. Empty when the
 * trail cannot be loaded.
 */
export async function loadTrailPoints(): Promise<{ lat: number; lng: number }[]> {
	const result = await loadTrailDataset();
	return result.ok ? result.data.enhanced.map(({ lat, lng }) => ({ lat, lng })) : [];
}
