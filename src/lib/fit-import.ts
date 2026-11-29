import type { ParsedTrack, TrackPoint } from './gpx-parser';

/** FIT stores angles as "semicircles": 2^31 of them make 180 degrees. */
const DEGREES_PER_SEMICIRCLE = 180 / 2 ** 31;

/** Whether the bytes start like a FIT file: the ".FIT" mark at byte 8 of the
 *  header. Twelve bytes are enough to tell. */
export function looksLikeFit(bytes: Uint8Array): boolean {
	return bytes.length >= 12 && bytes[8] === 0x2e && bytes[9] === 0x46 && bytes[10] === 0x49 && bytes[11] === 0x54;
}

function finiteNumber(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * Reads a FIT activity file (what Garmin, Wahoo, Coros and Suunto devices
 * record) into the same shape as a parsed GPX track. Points without a
 * position (a watch still looking for satellites, an indoor session) are left
 * out. Throws when the bytes are not a FIT file; a file cut short still gives
 * the points before the cut.
 *
 * The FIT SDK is loaded on demand so it stays out of the first-load bundle
 * (the course export loads it the same way).
 */
export async function parseFitTrack(bytes: Uint8Array): Promise<ParsedTrack> {
	const { Decoder, Stream } = await import('@garmin/fitsdk');
	const decoder = new Decoder(Stream.fromByteArray(bytes));
	if (!decoder.isFIT()) throw new Error('Not a FIT file');
	const { messages } = decoder.read({ applyScaleAndOffset: true, convertDateTimesToDates: true });

	const points: TrackPoint[] = [];
	for (const record of messages.recordMesgs ?? []) {
		const rawLat = finiteNumber(record.positionLat);
		const rawLng = finiteNumber(record.positionLong);
		if (rawLat === undefined || rawLng === undefined) continue;
		const lat = rawLat * DEGREES_PER_SEMICIRCLE;
		const lng = rawLng * DEGREES_PER_SEMICIRCLE;
		if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
		const point: TrackPoint = { lat, lng };
		const ele = finiteNumber(record.enhancedAltitude) ?? finiteNumber(record.altitude);
		if (ele !== undefined) point.ele = ele;
		const time: unknown = record.timestamp;
		if (time instanceof Date && Number.isFinite(time.getTime())) point.time = time;
		points.push(point);
	}

	const name =
		nonEmptyString(messages.sportMesgs?.[0]?.name) ?? nonEmptyString(messages.sessionMesgs?.[0]?.sportProfileName);
	return { name, points };
}
