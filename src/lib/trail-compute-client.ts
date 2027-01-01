'use client';

/**
 * Main-thread client for the trail computation worker. Spawns a one-shot
 * worker per call (the trail loads once per session; keeping a warm worker
 * alive would only hold its heap) and resolves with the computed dataset as
 * typed-array columns (see trail-columns.ts), or rejects so the caller can
 * fall back to the synchronous path.
 */

import { isTrailColumns, type TrailColumns } from './trail-columns';

const WORKER_TIMEOUT_MS = 20_000;

type WorkerResponse = { ok: true; columns: unknown } | { ok: false; error: string };

/** What the trail is computed from: the compact trail file (unpacked) or the GPX text. */
export type TrailSource = { binary: ArrayBuffer } | { gpxText: string };

export function computeTrailColumnsInWorker(source: TrailSource): Promise<TrailColumns> {
	return new Promise((resolve, reject) => {
		if (typeof window === 'undefined' || typeof Worker === 'undefined') {
			reject(new Error('workers unavailable'));
			return;
		}
		let worker: Worker;
		try {
			worker = new Worker(new URL('../workers/trail-compute.worker.ts', import.meta.url));
		} catch (err) {
			reject(err instanceof Error ? err : new Error('worker construction failed'));
			return;
		}
		const timeout = setTimeout(() => {
			worker.terminate();
			reject(new Error('trail worker timed out'));
		}, WORKER_TIMEOUT_MS);
		worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
			clearTimeout(timeout);
			worker.terminate();
			if (!event.data.ok) reject(new Error(event.data.error));
			else if (isTrailColumns(event.data.columns)) resolve(event.data.columns);
			else reject(new Error('trail worker returned an unexpected result'));
		};
		worker.onerror = (event) => {
			clearTimeout(timeout);
			worker.terminate();
			reject(new Error(event.message || 'trail worker error'));
		};
		// The worker gets its own copy of the file: the caller keeps the original
		// for the main-thread fallback when the worker fails.
		if ('binary' in source) {
			const copy = source.binary.slice(0);
			worker.postMessage({ binary: copy }, [copy]);
		} else {
			worker.postMessage(source);
		}
	});
}
