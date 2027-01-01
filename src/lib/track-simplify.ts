/** Douglas-Peucker tolerance for imported tracks, meters. GPS recorders emit
 *  a point every 1-5 m; 5 m keeps the visual shape and every stat the app
 *  derives (completion uses a 150 m gate, coverage a 25 m gate) while cutting
 *  a recorded multi-day hike by 80-95% - the difference between a panel that
 *  opens instantly and one that locks the main thread for seconds. */
const SIMPLIFY_TOLERANCE_M = 5;

/** A simplified track's height profile may be off by about this much (more
 *  only when the heights are too jittery to follow, see the budget below).
 *  About the wobble of GPS heights, and the same step a rise has to pass to
 *  count as ascent in the track stats. */
const HEIGHT_TOLERANCE_M = 5;
/** The most points the height pass may add: this many times what the line
 *  itself kept, and never fewer than the minimum. Keeps a noisy altitude
 *  channel from undoing the simplification. */
const HEIGHT_POINTS_BUDGET_FACTOR = 3;
const HEIGHT_POINTS_MIN_BUDGET = 500;

/** Iterative Douglas-Peucker on track points (equirectangular meters),
 *  followed by a pass that adds back the points the height profile needs
 *  (see keepHeights). Keeps the original point objects, so timestamps and
 *  elevation survive. Endpoints always survive. Moving time is NOT derived
 *  from the result: a straight stretch keeps only a few points, so it is
 *  measured on the full recording before simplifying (see `timing` on the
 *  stored track). */
export function simplifyTrackPoints<T extends { lat: number; lng: number; ele?: number }>(
	points: T[],
	toleranceM: number = SIMPLIFY_TOLERANCE_M,
	heightToleranceM: number = HEIGHT_TOLERANCE_M,
): T[] {
	if (points.length <= 2) return points;
	const cosLat = Math.cos((points[0].lat * Math.PI) / 180);
	const M_PER_DEG = 111_320;
	const x = (p: T): number => p.lng * cosLat * M_PER_DEG;
	const y = (p: T): number => p.lat * M_PER_DEG;
	const keep = douglasPeuckerKeep(points, toleranceM, x, y);
	if (heightToleranceM > 0) {
		// Jittery heights (a recorder whose altitude jumps several metres from
		// one point to the next) would bring back nearly every point. The
		// tolerance doubles until the heights add a bounded number of points; a
		// profile too noisy even then is not worth keeping point for point.
		let keptCount = 0;
		for (let i = 0; i < keep.length; i++) keptCount += keep[i];
		const budget = Math.max(HEIGHT_POINTS_MIN_BUDGET, keptCount * HEIGHT_POINTS_BUDGET_FACTOR);
		for (let tolerance = heightToleranceM; tolerance <= heightToleranceM * 8; tolerance *= 2) {
			const withHeights = keep.slice();
			if (keepHeights(points, withHeights, x, y, tolerance, budget)) {
				keep.set(withHeights);
				break;
			}
		}
	}
	const out: T[] = [];
	for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
	return out;
}

/** The Douglas-Peucker pass itself: marks with 1 the points a line needs to
 *  stay within `toleranceM` of the original. Iterative, so a track of any
 *  length cannot overflow the stack. Endpoints are always kept. */
function douglasPeuckerKeep<T>(
	points: readonly T[],
	toleranceM: number,
	x: (p: T) => number,
	y: (p: T) => number,
): Uint8Array {
	const keep = new Uint8Array(points.length);
	keep[0] = 1;
	keep[points.length - 1] = 1;
	const stack: [number, number][] = [[0, points.length - 1]];
	while (stack.length > 0) {
		const [lo, hi] = stack.pop() as [number, number];
		if (hi - lo < 2) continue;
		const ax = x(points[lo]);
		const ay = y(points[lo]);
		const bx = x(points[hi]);
		const by = y(points[hi]);
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let maxD2 = -1;
		let maxIdx = -1;
		for (let i = lo + 1; i < hi; i++) {
			const px = x(points[i]) - ax;
			const py = y(points[i]) - ay;
			let d2: number;
			if (len2 === 0) {
				d2 = px * px + py * py;
			} else {
				const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
				const ex = px - t * dx;
				const ey = py - t * dy;
				d2 = ex * ex + ey * ey;
			}
			if (d2 > maxD2) {
				maxD2 = d2;
				maxIdx = i;
			}
		}
		if (maxD2 > toleranceM * toleranceM) {
			keep[maxIdx] = 1;
			stack.push([lo, maxIdx], [maxIdx, hi]);
		}
	}
	return keep;
}

/**
 * Indices of the points that draw a line to within `toleranceM`, in order.
 * For showing a long line at low zoom with a fraction of its points: the
 * caller keeps the full line and picks these out of it. No height pass: a
 * drawn line has no profile.
 */
export function simplifiedIndices(points: readonly { lat: number; lng: number }[], toleranceM: number): Uint32Array {
	if (points.length <= 2) return Uint32Array.from(points.keys());
	const cosLat = Math.cos((points[0].lat * Math.PI) / 180);
	const M_PER_DEG = 111_320;
	const keep = douglasPeuckerKeep(
		points,
		toleranceM,
		(p) => p.lng * cosLat * M_PER_DEG,
		(p) => p.lat * M_PER_DEG,
	);
	let count = 0;
	for (let i = 0; i < keep.length; i++) count += keep[i];
	const indices = new Uint32Array(count);
	for (let i = 0, k = 0; i < keep.length; i++) if (keep[i]) indices[k++] = i;
	return indices;
}

/** Marks in `keep` the points a simplified line needs to keep its heights.
 *  Douglas-Peucker looks at the line from above: on a straight ridge or a
 *  straight valley road it drops every point between the ends, the summit
 *  among them, and the ascent summed over what is left cuts the mountain off.
 *  Between each two kept points, the dropped point whose height is furthest
 *  from the straight slope between them is kept when it is further than the
 *  tolerance, and so on in both halves. Points without a height are never
 *  added and a pair with a heightless end is left as it is. Returns false,
 *  with `keep` partly filled, as soon as more than `budget` points are added. */
function keepHeights<T extends { ele?: number }>(
	points: readonly T[],
	keep: Uint8Array,
	x: (p: T) => number,
	y: (p: T) => number,
	toleranceM: number,
	budget: number,
): boolean {
	// Distance along the recorded line: the slope between two kept points is
	// judged over it, not over the straight line between them.
	const along = new Float64Array(points.length);
	for (let i = 1; i < points.length; i++) {
		along[i] = along[i - 1] + Math.hypot(x(points[i]) - x(points[i - 1]), y(points[i]) - y(points[i - 1]));
	}
	let added = 0;
	const stack: [number, number][] = [];
	let prev = -1;
	for (let i = 0; i < points.length; i++) {
		if (!keep[i]) continue;
		if (prev >= 0) stack.push([prev, i]);
		prev = i;
	}
	while (stack.length > 0) {
		const [from, to] = stack.pop() as [number, number];
		if (to - from < 2) continue;
		const z0 = points[from].ele;
		const z1 = points[to].ele;
		if (typeof z0 !== 'number' || typeof z1 !== 'number') continue;
		const d0 = along[from];
		const span = along[to] - d0;
		let worst = toleranceM;
		let at = -1;
		for (let i = from + 1; i < to; i++) {
			const z = points[i].ele;
			if (typeof z !== 'number') continue;
			const share = span > 0 ? (along[i] - d0) / span : 0;
			const off = Math.abs(z - (z0 + (z1 - z0) * share));
			if (off > worst) {
				worst = off;
				at = i;
			}
		}
		if (at > 0) {
			if (++added > budget) return false;
			keep[at] = 1;
			stack.push([from, at], [at, to]);
		}
	}
	return true;
}
