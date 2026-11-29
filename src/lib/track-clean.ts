import type { TrackPoint } from './gpx-parser';
import { haversineDistanceM } from './haversine';

/** Faster than this (18 km/h) is not something a hiker does: a jump of the
 *  GPS, as under a cliff or in a gorge where a fix lands hundreds of metres
 *  away for a point or two. */
const TOP_SPEED_MPS = 5;
/** Between two points written in the same second, more than this is a jump. */
const SAME_SECOND_JUMP_M = 30;
/** More jumps than this share of the points, and the recording is not a hike
 *  with a few bad fixes (a ride, or a drive to the trailhead left in): it is
 *  kept exactly as recorded. */
const MOST_JUMPS_SHARE = 0.05;

export interface CleanedTrack {
	points: TrackPoint[];
	/** How many points were left out as GPS jumps. */
	dropped: number;
}

/** The recording without the jumps of the GPS: a point is dropped when
 *  getting to it from the last point kept would take more than a hiker's top
 *  speed. The allowance grows with time, so a track that really moved on is
 *  picked up again a few points later. The first point always stays.
 *
 *  Jumps are told by speed, so only a recording with a time on every point
 *  can lose them; any other is returned as it is. One bad fix otherwise adds
 *  its detour to the distance and can set the largest deviation from the
 *  trail on its own. */
export function withoutGpsJumps(points: TrackPoint[]): CleanedTrack {
	if (points.length < 3) return { points, dropped: 0 };
	for (const p of points) {
		if (!(p.time instanceof Date) || !Number.isFinite(p.time.getTime())) return { points, dropped: 0 };
	}

	const kept: TrackPoint[] = [points[0]];
	for (let i = 1; i < points.length; i++) {
		const before = kept[kept.length - 1];
		const point = points[i];
		const seconds = (point.time!.getTime() - before.time!.getTime()) / 1000;
		const stepM = haversineDistanceM(before.lat, before.lng, point.lat, point.lng);
		// Two points in the same second cannot be told apart by speed: a wobble
		// of a few metres stays.
		if (seconds > 0 ? stepM / seconds > TOP_SPEED_MPS : stepM > SAME_SECOND_JUMP_M) continue;
		kept.push(point);
	}

	const dropped = points.length - kept.length;
	if (dropped === 0) return { points, dropped: 0 };
	// A short track may lose a point or two whatever its length.
	const most = Math.max(2, points.length * MOST_JUMPS_SHARE);
	return dropped > most ? { points, dropped: 0 } : { points: kept, dropped };
}
