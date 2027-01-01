'use client';

import { useEffect } from 'react';
import { loadTrailGpxText } from '@/lib/gpx-cache';
import { useStore, type StoreState } from '@/lib/store';

/**
 * The trail's GPX text, fetched once `wanted` turns true (a download dialog
 * opens) and then kept in the store for the session. Null until it arrives,
 * and for good when it cannot be fetched: callers write the GPX from the
 * loaded trail points in the meantime.
 */
export function useRawTrailGpx(wanted: boolean): string | null {
	const rawGpxData = useStore((state: StoreState) => state.rawGpxData);
	const setRawGpxData = useStore((state: StoreState) => state.setRawGpxData);

	useEffect(() => {
		if (!wanted || rawGpxData) return;
		let cancelled = false;
		void loadTrailGpxText().then((text) => {
			if (text && !cancelled) setRawGpxData(text);
		});
		return () => {
			cancelled = true;
		};
	}, [wanted, rawGpxData, setRawGpxData]);

	return rawGpxData;
}
