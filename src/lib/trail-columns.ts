/**
 * The computed trail as typed-array columns: the form it crosses the worker
 * boundary in and the form it is kept in IndexedDB.
 *
 * The app works on an array of point objects (EnhancedTrailPoint[]), about
 * 156,000 of them. Copying that array between threads or reading it back from
 * IndexedDB is a structured clone of every object, which costs more than
 * computing the trail in the first place and takes some 36 MB of storage. The
 * same numbers as eight Float64Arrays are about 10 MB, move between threads
 * without a copy (transferables) and read back from storage as plain memory.
 * Inflating them into the point objects is one cheap loop on the main thread.
 *
 * Float64 throughout, so a trail that went through columns is bit for bit the
 * trail that was computed.
 */
import type { ComputedTrailData } from './trail-compute';
import type { EnhancedTrailPoint } from './store/types';

/** Marks "no section" in the section column. */
const NO_SECTION = 255;

export interface TrailColumns {
	/** Bumped with the shape; a record of another version is not read. */
	version: 1;
	count: number;
	hasElevation: boolean;
	metadata: ComputedTrailData['metadata'];
	lat: Float64Array;
	lng: Float64Array;
	elevation: Float64Array;
	distanceFromStart: Float64Array;
	elevationGainFromStart: Float64Array;
	elevationLossFromStart: Float64Array;
	bearingDeg: Float64Array;
	gradePct: Float64Array;
	gradeBand: Uint8Array;
	/** Index into sectionNames, or NO_SECTION. */
	section: Uint8Array;
	sectionNames: string[];
	/** ComputedTrailData.overview, as computed. */
	overview: Uint32Array;
}

const FLOAT_COLUMNS = [
	'lat',
	'lng',
	'elevation',
	'distanceFromStart',
	'elevationGainFromStart',
	'elevationLossFromStart',
	'bearingDeg',
	'gradePct',
] as const;

export function toTrailColumns(data: ComputedTrailData): TrailColumns {
	const points = data.enhanced;
	const count = points.length;
	const columns: TrailColumns = {
		version: 1,
		count,
		hasElevation: data.hasElevation,
		metadata: data.metadata,
		lat: new Float64Array(count),
		lng: new Float64Array(count),
		elevation: new Float64Array(count),
		distanceFromStart: new Float64Array(count),
		elevationGainFromStart: new Float64Array(count),
		elevationLossFromStart: new Float64Array(count),
		bearingDeg: new Float64Array(count),
		gradePct: new Float64Array(count),
		gradeBand: new Uint8Array(count),
		section: new Uint8Array(count),
		sectionNames: [],
		overview: data.overview,
	};
	const sectionIndex = new Map<string, number>();
	for (let i = 0; i < count; i++) {
		const p = points[i];
		columns.lat[i] = p.lat;
		columns.lng[i] = p.lng;
		columns.elevation[i] = p.elevation;
		columns.distanceFromStart[i] = p.distanceFromStart;
		columns.elevationGainFromStart[i] = p.elevationGainFromStart;
		columns.elevationLossFromStart[i] = p.elevationLossFromStart;
		columns.bearingDeg[i] = p.bearingDeg;
		columns.gradePct[i] = p.gradePct;
		columns.gradeBand[i] = p.gradeBand;
		if (p.sectionName === undefined) {
			columns.section[i] = NO_SECTION;
		} else {
			let index = sectionIndex.get(p.sectionName);
			if (index === undefined) {
				index = columns.sectionNames.length;
				columns.sectionNames.push(p.sectionName);
				sectionIndex.set(p.sectionName, index);
			}
			columns.section[i] = index;
		}
	}
	return columns;
}

export function fromTrailColumns(columns: TrailColumns): ComputedTrailData {
	const { count } = columns;
	const enhanced = new Array<EnhancedTrailPoint>(count);
	for (let i = 0; i < count; i++) {
		const section = columns.section[i];
		enhanced[i] = {
			lat: columns.lat[i],
			lng: columns.lng[i],
			elevation: columns.elevation[i],
			distanceFromStart: columns.distanceFromStart[i],
			elevationGainFromStart: columns.elevationGainFromStart[i],
			elevationLossFromStart: columns.elevationLossFromStart[i],
			index: i,
			sectionName: section === NO_SECTION ? undefined : columns.sectionNames[section],
			bearingDeg: columns.bearingDeg[i],
			gradePct: columns.gradePct[i],
			gradeBand: columns.gradeBand[i] as EnhancedTrailPoint['gradeBand'],
		};
	}
	return { hasElevation: columns.hasElevation, enhanced, overview: columns.overview, metadata: columns.metadata };
}

/** The buffers to hand over with postMessage, so the columns move instead of being copied. */
export function trailColumnBuffers(columns: TrailColumns): ArrayBuffer[] {
	const buffers: ArrayBuffer[] = FLOAT_COLUMNS.map((name) => columns[name].buffer as ArrayBuffer);
	buffers.push(
		columns.gradeBand.buffer as ArrayBuffer,
		columns.section.buffer as ArrayBuffer,
		columns.overview.buffer as ArrayBuffer,
	);
	return buffers;
}

/** Shape guard for a record read back from storage or received from the worker. */
export function isTrailColumns(value: unknown): value is TrailColumns {
	if (!value || typeof value !== 'object') return false;
	const c = value as Partial<TrailColumns>;
	if (c.version !== 1 || typeof c.count !== 'number' || !(c.count > 0)) return false;
	if (typeof c.hasElevation !== 'boolean' || !c.metadata || typeof c.metadata.totalDistanceM !== 'number') {
		return false;
	}
	if (!Array.isArray(c.sectionNames)) return false;
	for (const name of FLOAT_COLUMNS) {
		const column = c[name];
		if (!(column instanceof Float64Array) || column.length !== c.count) return false;
	}
	return (
		c.gradeBand instanceof Uint8Array &&
		c.gradeBand.length === c.count &&
		c.section instanceof Uint8Array &&
		c.section.length === c.count &&
		c.overview instanceof Uint32Array &&
		c.overview.length >= 1 &&
		c.overview.length <= c.count
	);
}
