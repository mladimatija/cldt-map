/**
 * Trail computation Web Worker: builds the enhanced trail dataset off the main
 * thread, from the compact trail file or from the GPX text, and hands it back
 * as typed-array columns whose buffers are transferred, not copied. One job
 * per message; the client terminates the worker after the response, so no
 * lifecycle state lives here.
 */

import { computeFromBinary, computeFromGpx } from '@/lib/trail-compute';
import { toTrailColumns, trailColumnBuffers } from '@/lib/trail-columns';

type TrailWorkerRequest = { gpxText: string } | { binary: ArrayBuffer };

self.onmessage = (event: MessageEvent<TrailWorkerRequest>) => {
	try {
		const request = event.data;
		const computed = 'binary' in request ? computeFromBinary(request.binary) : computeFromGpx(request.gpxText);
		const columns = toTrailColumns(computed);
		self.postMessage({ ok: true as const, columns }, { transfer: trailColumnBuffers(columns) });
	} catch (error) {
		self.postMessage({ ok: false as const, error: error instanceof Error ? error.message : 'worker failure' });
	}
};
