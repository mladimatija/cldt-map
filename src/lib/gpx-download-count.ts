import { siteMetadata } from './metadata';

/** cldt.hr endpoint that adds one to the yearly GPX download count. It counts
 *  only requests whose Origin is cldt.hr or map.cldt.hr, so previews and local
 *  builds never add to it. */
const GPX_COUNT_URL = `${siteMetadata.companyUrl}/wp-json/cldt/v1/gpx-download`;

/**
 * Tells cldt.hr that the trail (or a part of it) was downloaded as GPX, so the
 * association's usage figures include the map's downloads as well as the site's.
 * Sends nothing but the request itself: no body, no cookies, no position. Fire
 * and forget: a failure (offline, blocked) never affects the download.
 * Call it for trail tracks only, not for exports of the hiker's own waypoints or
 * journal.
 */
export function countTrailGpxDownload(): void {
	if (typeof window === 'undefined' || typeof fetch !== 'function') return;
	if (window.location.origin !== siteMetadata.url) return;
	try {
		void fetch(GPX_COUNT_URL, {
			method: 'POST',
			mode: 'no-cors',
			credentials: 'omit',
			keepalive: true,
			cache: 'no-store',
			referrerPolicy: 'origin',
		}).catch(() => undefined);
	} catch {
		// A fetch that throws synchronously (very old browsers) is ignored too.
	}
}
