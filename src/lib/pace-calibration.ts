import { gradeSegmentSeconds } from './distance-utils';
import type { TrackPoint } from './gpx-parser';
import { haversineDistanceM } from './haversine';
import { trackTiming } from './imported-tracks';
import { clampPaceFactor, effectivePaceKmh, PACE_FACTOR_DEFAULT } from './pack-weight';
import type { ImportedTrack } from './store/types';

/** A recording shorter than this says little about the pace of a day's walk. */
const SHORTEST_TRACK_M = 3000;
/** With fewer recordings than this there is no "usual" pace... */
const FEWEST_TRACKS = 3;
/** ...unless they add up to this much walking (one multi-day recording). */
const ENOUGH_TOTAL_M = 30_000;
/** The pace slider moves in these steps; a suggestion lands on one. */
export const PACE_FACTOR_STEP = 0.05;
/** The grade model is fed the recorded heights at this spacing, so the wobble
 *  of GPS heights between two neighbouring points does not read as a slope. */
const PROFILE_STEP_M = 100;
/** Fewer points with a height than this share, and the recording is timed
 *  with the flat formula. */
const MIN_HEIGHT_SHARE = 0.9;

export interface PaceCalibrationSettings {
	walkingPaceKmh: number;
	gradeAdjusted: boolean;
	packBaseWeightKg: number | null;
	packEtaAdjust: boolean;
}

export interface PaceSuggestion {
	/** The pace factor that would make the ETA model reproduce the recorded
	 *  moving times: clamped to the slider's range and rounded to its step. */
	factor: number;
	/** How many recordings it is the median of. */
	trackCount: number;
	/** Their total length, metres. */
	totalDistanceM: number;
}

/** Seconds the ETA model gives a recorded line at the given speed. With
 *  `gradeAdjusted` and heights on the recording, the same per-segment grade
 *  model the trail ETAs use, over the recorded profile; else the flat formula.
 *  Returns 0 for a line without length. */
function modelSeconds(points: readonly TrackPoint[], speedMps: number, gradeAdjusted: boolean): number {
	let totalM = 0;
	// Cumulative distance and height of the points that carry a height.
	const alongM: number[] = [];
	const heights: number[] = [];
	for (let i = 0; i < points.length; i++) {
		if (i > 0) totalM += haversineDistanceM(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
		const ele = points[i].ele;
		if (typeof ele === 'number' && Number.isFinite(ele)) {
			alongM.push(totalM);
			heights.push(ele);
		}
	}
	if (!(totalM > 0) || !(speedMps > 0)) return 0;
	if (!gradeAdjusted || heights.length < 2 || heights.length < points.length * MIN_HEIGHT_SHARE) {
		return totalM / speedMps;
	}

	let seconds = 0;
	let cursor = 0;
	let prevHeight = heights[0];
	// The stretch before the first height and after the last is walked flat.
	seconds += alongM[0] / speedMps;
	seconds += (totalM - alongM[alongM.length - 1]) / speedMps;
	const endM = alongM[alongM.length - 1];
	for (let fromM = alongM[0]; fromM < endM; fromM += PROFILE_STEP_M) {
		const toM = Math.min(fromM + PROFILE_STEP_M, endM);
		while (cursor < alongM.length - 2 && alongM[cursor + 1] < toM) cursor++;
		const span = alongM[cursor + 1] - alongM[cursor];
		const share = span > 0 ? Math.min(1, Math.max(0, (toM - alongM[cursor]) / span)) : 1;
		const height = heights[cursor] + (heights[cursor + 1] - heights[cursor]) * share;
		const stepM = toM - fromM;
		if (stepM > 0) seconds += gradeSegmentSeconds(stepM, height - prevHeight, speedMps);
		prevHeight = height;
	}
	return seconds;
}

/**
 * The personal pace adjustment the imported recordings point to: for each
 * recording long enough to go by, how much faster or slower it was walked
 * than the ETA model says under the current pace, grade and pack settings;
 * then the median of those, so one unusual day does not set it.
 *
 * Null when there is too little to go by: fewer than three usable recordings
 * that also add up to less than 30 km. A recording is usable when it has
 * timestamps (a moving time) and is at least 3 km long.
 */
export function suggestPaceFactor(
	tracks: readonly ImportedTrack[],
	settings: PaceCalibrationSettings,
): PaceSuggestion | null {
	const speedMps =
		(effectivePaceKmh(settings.walkingPaceKmh, settings.packBaseWeightKg, settings.packEtaAdjust, PACE_FACTOR_DEFAULT) *
			1000) /
		3600;
	if (!(speedMps > 0)) return null;

	const ratios: number[] = [];
	let totalDistanceM = 0;
	for (const track of tracks) {
		let distanceM = 0;
		for (let i = 1; i < track.points.length; i++) {
			const a = track.points[i - 1];
			const b = track.points[i];
			distanceM += haversineDistanceM(a.lat, a.lng, b.lat, b.lng);
		}
		if (distanceM < SHORTEST_TRACK_M) continue;
		const movingSec = trackTiming(track).movingSec;
		if (!(movingSec > 0)) continue;
		const predictedSec = modelSeconds(track.points, speedMps, settings.gradeAdjusted);
		if (!(predictedSec > 0)) continue;
		ratios.push(predictedSec / movingSec);
		totalDistanceM += distanceM;
	}
	if (ratios.length === 0) return null;
	if (ratios.length < FEWEST_TRACKS && totalDistanceM < ENOUGH_TOTAL_M) return null;

	ratios.sort((a, b) => a - b);
	const middle = Math.floor(ratios.length / 2);
	const median = ratios.length % 2 ? ratios[middle] : (ratios[middle - 1] + ratios[middle]) / 2;
	const factor = clampPaceFactor(Math.round(median / PACE_FACTOR_STEP) * PACE_FACTOR_STEP);
	// Rounded again: 23 * 0.05 is 1.1500000000000001 in floating point.
	return { factor: Math.round(factor * 100) / 100, trackCount: ratios.length, totalDistanceM };
}
