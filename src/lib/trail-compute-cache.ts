'use client';

/**
 * Persisted cache of the worker-computed trail dataset (localforage / IndexedDB).
 *
 * Cold-loading the trail downloads the track and runs the O(n) enhancement
 * pass (cumulative distance, gain/loss, section, bearing, grade per point).
 * Within one NEXT_PUBLIC_CACHE_VERSION the track is always the same, so the
 * result, keyed by that version, lets repeat visits skip the download and the
 * worker, and is what the trail loads from when offline. The dataset is the
 * same for both travel directions, so a direction flip needs no reload at all.
 *
 * It is stored as typed-array columns (trail-columns.ts), about 10 MB that
 * IndexedDB reads back as plain memory. Stored as the array of point objects
 * the app works on it was some 36 MB, and cloning it out of IndexedDB took
 * longer than computing it.
 *
 * Invalidation:
 * - A NEXT_PUBLIC_CACHE_VERSION bump changes the key AND re-fetches the track.
 * - A retry after a failed load clears every record.
 * - SCHEMA_VERSION (below) must be bumped whenever ComputedTrailData's shape or
 *   the computeTrailData / parseTrackPoints / TRAIL_SECTIONS logic changes, so
 *   datasets written by an older build are ignored rather than mis-hydrated.
 */

import localforage from 'localforage';
import { isTrailColumns, type TrailColumns } from './trail-columns';

const store = localforage.createInstance({ name: 'cldt-map', storeName: 'trail-computed' });

/** Bump on any change to the stored shape or the enhancement logic.
 *  2: one dataset in file (SOBO) order for both directions.
 *  3: the enhanced points only, without the separate coordinate and elevation copies.
 *  4: typed-array columns instead of an array of point objects. */
const SCHEMA_VERSION = 4;

/** Cache key for a given GPX cache version. The dataset no longer depends on
 *  the travel direction, so one record serves both. */
export function computedTrailCacheKey(version: string | undefined): string {
	return `computed:${SCHEMA_VERSION}:${version ?? '1'}`;
}

/** Returns the cached dataset for `key`, or null on miss / corruption / error.
 *  A record of an older schema sits under another key and is never read. */
export async function loadComputedTrail(key: string): Promise<TrailColumns | null> {
	try {
		const data = await store.getItem<unknown>(key);
		return isTrailColumns(data) ? data : null;
	} catch {
		return null;
	}
}

/** Drops every stored dataset (best-effort), so the next load recomputes it. */
export async function clearComputedTrails(): Promise<void> {
	try {
		await store.clear();
	} catch {
		// best-effort; a stale record is only a slower path, never a broken one
	}
}

/**
 * Persists the computed dataset (best-effort) and prunes every other record,
 * including those older builds wrote, so the store holds exactly one dataset.
 * A write failure must never break trail loading. Resolves true when the
 * dataset is stored.
 */
export async function saveComputedTrail(key: string, columns: TrailColumns): Promise<boolean> {
	try {
		await store.setItem(key, columns);
		const keys = await store.keys();
		await Promise.all(keys.filter((k) => k !== key).map((k) => store.removeItem(k)));
		return true;
	} catch {
		// best-effort cache write; ignore quota / private-mode failures
		return false;
	}
}
