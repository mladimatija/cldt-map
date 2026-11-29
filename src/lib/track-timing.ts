import type { TrackPoint } from './gpx-parser';
import { haversineDistanceM } from './haversine';

/** Moving time is judged over stretches of at least this long, by how far the
 *  stretch got in a straight line: a recorder that writes a point a second
 *  wobbles on the spot at a standstill, and that wobble must not count as
 *  walking. Judging stretches instead of the gap between two neighbouring
 *  points also keeps the result right for sparse tracks (a recorder that
 *  writes a point every 20 m, or a track already simplified for storage),
 *  where a long gap between two points is ordinary walking. */
const STRETCH_S = 30;
/** Slower than this over a stretch (about 0.5 km/h) counts as standing still.
 *  Low on purpose: a steep climb is slow. */
const MOVING_MPS = 0.15;
/** The most time one stretch can count: its length at a slow walk (0.9 km/h)
 *  plus its climb at a slow climb (360 m an hour). A sparse track says
 *  nothing of a rest between two points; this keeps a long rest inside one
 *  stretch from counting as moving. */
const SLOWEST_MPS = 0.25;
const SLOWEST_CLIMB_MPS = 0.1;
/** A standstill has to last this long to count as a stop. */
const STOP_MIN_S = 120;

export interface MovingStats {
	/** Seconds in motion; 0 when fewer than two points carry a time. */
	movingSec: number;
	/** Standstills of at least two minutes. */
	stopCount: number;
}

/** Moving time and stop count of a recorded track, from its timestamps.
 *  Points without a time, and points timed before the one ahead of them, are
 *  left out. Works on full recordings and on simplified ones; the full
 *  recording is the better input because it still shows a rest on a straight
 *  stretch. */
export function movingStats(points: readonly TrackPoint[]): MovingStats {
	const timed: { point: TrackPoint; ms: number }[] = [];
	for (const point of points) {
		if (!(point.time instanceof Date)) continue;
		const ms = point.time.getTime();
		if (!Number.isFinite(ms)) continue;
		if (timed.length > 0 && ms < timed[timed.length - 1].ms) continue;
		timed.push({ point, ms });
	}

	let movingSec = 0;
	let stopCount = 0;
	// Length of the standstill in progress; it ends with the next stretch that
	// moved the whole time.
	let standingSec = 0;
	let from = 0;
	let pathM = 0;
	for (let i = 1; i < timed.length; i++) {
		const a = timed[i - 1].point;
		const b = timed[i].point;
		pathM += haversineDistanceM(a.lat, a.lng, b.lat, b.lng);
		const seconds = (timed[i].ms - timed[from].ms) / 1000;
		if (seconds < STRETCH_S && i < timed.length - 1) continue;
		if (seconds > 0) {
			const start = timed[from].point;
			const crowM = haversineDistanceM(start.lat, start.lng, b.lat, b.lng);
			let counted = 0;
			if (crowM / seconds >= MOVING_MPS) {
				const climbM = typeof start.ele === 'number' && typeof b.ele === 'number' ? Math.abs(b.ele - start.ele) : 0;
				counted = Math.min(seconds, pathM / SLOWEST_MPS + climbM / SLOWEST_CLIMB_MPS);
			}
			movingSec += counted;
			if (counted < seconds) {
				standingSec += seconds - counted;
			} else {
				if (standingSec >= STOP_MIN_S) stopCount++;
				standingSec = 0;
			}
		}
		from = i;
		pathM = 0;
	}
	if (standingSec >= STOP_MIN_S) stopCount++;
	return { movingSec, stopCount };
}
