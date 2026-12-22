'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { useMapStore, useStore } from '@/lib/store';
import { totalCompletedKm, type CompletionInterval } from '@/lib/completion';
import {
	readSeenMilestones,
	reachedMilestones,
	writeSeenMilestones,
	type Milestone,
	type MilestoneId,
} from '@/lib/milestones';

const TOAST_MS = 6000;

/** Milestones reached by the current progress, or null while the trail is still loading. */
function currentReached(): Milestone[] | null {
	const totalKm = useStore.getState().trailMetadata.totalDistance;
	if (!(totalKm > 0)) return null;
	const intervals: CompletionInterval[] = useMapStore.getState().completedIntervals;
	return reachedMilestones(Math.min(totalCompletedKm(intervals), totalKm), totalKm);
}

/**
 * Congratulates the hiker when their marked progress reaches a new milestone
 * (100, 250, 500 km … the whole trail) while the map is open. Progress already
 * there when the map loads counts as seen, so only new distance is celebrated;
 * unmarking below a milestone lets it be celebrated again. Off during the demo.
 */
export function ProgressMilestoneToast(): React.ReactElement | null {
	const t = useTranslations('progress');
	const [shown, setShown] = useState<Milestone | null>(null);

	useEffect(() => {
		let ready = false;
		let lastIntervals: unknown = null;
		let lastTotal = 0;
		const sync = (reached: Milestone[]): Set<MilestoneId> => {
			const ids = new Set(reached.map((m) => m.id));
			writeSeenMilestones(ids);
			return ids;
		};
		// The baseline: what is reached when the map (and the trail) loads.
		const baseline = (): boolean => {
			if (useMapStore.getState().demoModeActive) return false;
			const reached = currentReached();
			if (!reached) return false;
			sync(reached);
			return true;
		};
		const onChange = (): void => {
			const intervals = useMapStore.getState().completedIntervals;
			const total = useStore.getState().trailMetadata.totalDistance;
			if (intervals === lastIntervals && total === lastTotal) return;
			lastIntervals = intervals;
			lastTotal = total;
			if (!ready) {
				ready = baseline();
				return;
			}
			if (useMapStore.getState().demoModeActive) return;
			const reached = currentReached();
			if (!reached) return;
			const seen = readSeenMilestones() ?? new Set<MilestoneId>();
			const fresh = reached.filter((m) => !seen.has(m.id));
			sync(reached);
			if (fresh.length > 0) setShown(fresh[fresh.length - 1]);
		};
		lastIntervals = useMapStore.getState().completedIntervals;
		lastTotal = useStore.getState().trailMetadata.totalDistance;
		ready = baseline();
		const offMap = useMapStore.subscribe(onChange);
		const offMain = useStore.subscribe(onChange);
		return () => {
			offMap();
			offMain();
		};
	}, []);

	useEffect(() => {
		if (!shown) return;
		const id = window.setTimeout(() => setShown(null), TOAST_MS);
		return () => window.clearTimeout(id);
	}, [shown]);

	if (!shown || typeof document === 'undefined') return null;

	const label = shown.full ? t('milestoneFull') : t('milestoneKm', { km: shown.km });
	// Portalled to <body>: the map container is its own stacking context, so a
	// toast inside it would sit under an open control panel.
	return createPortal(
		<div
			aria-live="polite"
			className="map-tooltip map-tooltip--pwa animate-slide-in-from-top fixed top-4 right-4 z-[var(--z-toast)] flex items-center gap-2 motion-reduce:animate-none"
			role="status"
		>
			<span aria-hidden className="text-lg leading-none">
				★
			</span>
			<p className="m-0 font-medium">{shown.full ? t('milestoneToastFull') : t('milestoneToast', { label })}</p>
			<button
				aria-label={t('milestoneToastClose')}
				className="-my-1 ml-1 flex h-8 w-8 items-center justify-center rounded text-gray-500 hover:text-gray-800 dark:hover:text-white"
				type="button"
				onClick={() => setShown(null)}
			>
				×
			</button>
		</div>,
		document.body,
	);
}
