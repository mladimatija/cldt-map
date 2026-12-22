/**
 * Distance milestones for the hiker's own progress (the km marked as hiked,
 * whatever the order). The association's badges are 100, 250 and 500 km; the
 * longer ones and the whole trail follow the same idea.
 */

export const MILESTONE_KMS = [100, 250, 500, 1000, 1500, 2000] as const;

/** Share of the trail that counts as the whole trail (allows tiny gaps in marking). */
const FULL_TRAIL_SHARE = 0.999;

export type MilestoneId = `km${(typeof MILESTONE_KMS)[number]}` | 'full';

export interface Milestone {
	id: MilestoneId;
	/** Distance in km at which the milestone is reached. */
	km: number;
	/** True for the whole-trail milestone. */
	full: boolean;
}

/** All milestones for a trail of `totalKm`, shortest first. Distance milestones
 *  at or beyond the trail length are left out, so the whole trail is always last. */
export function milestonesFor(totalKm: number): Milestone[] {
	const list: Milestone[] = MILESTONE_KMS.filter((km) => !(totalKm > 0) || km < totalKm * FULL_TRAIL_SHARE).map(
		(km) => ({ id: `km${km}` as MilestoneId, km, full: false }),
	);
	if (totalKm > 0) list.push({ id: 'full', km: totalKm * FULL_TRAIL_SHARE, full: true });
	return list;
}

/** Milestones reached with `doneKm` hiked. */
export function reachedMilestones(doneKm: number, totalKm: number): Milestone[] {
	return milestonesFor(totalKm).filter((m) => doneKm >= m.km);
}

/** The next milestone still ahead, or null once the whole trail is done. */
export function nextMilestone(doneKm: number, totalKm: number): Milestone | null {
	return milestonesFor(totalKm).find((m) => doneKm < m.km) ?? null;
}

const SEEN_KEY = 'cldt-milestones-seen';

/** Milestones already shown to the hiker, or null when nothing was stored yet. */
export function readSeenMilestones(): Set<MilestoneId> | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = window.localStorage.getItem(SEEN_KEY);
		if (raw === null) return null;
		const list: unknown = JSON.parse(raw);
		if (!Array.isArray(list)) return new Set();
		const valid = new Set<string>([...MILESTONE_KMS.map((km) => `km${km}`), 'full']);
		return new Set(list.filter((v): v is MilestoneId => typeof v === 'string' && valid.has(v)));
	} catch {
		return null;
	}
}

export function writeSeenMilestones(seen: Set<MilestoneId>): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
	} catch {
		// Storage full or blocked: the toast may show again next time, which is harmless.
	}
}
