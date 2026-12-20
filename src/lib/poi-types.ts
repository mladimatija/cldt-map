/** Dependency-free POI type constants and interfaces.
 *
 *  This module is intentionally a leaf: it MUST NOT import config.ts or any
 *  module that transitively imports it, because config.ts needs
 *  KNOWN_POI_TYPES and the import would be circular.
 */

/** All POI categories the v1 + Phase 2 renderer / settings recognise. The
 *  on-disk type field is intentionally open (any string), so future categories
 *  can be added without a schema migration - the renderer ignores unknown types
 *  and the settings panel grows a checkbox per known type. */
export type KnownPoiType =
	| 'town'
	| 'settlement'
	| 'peak'
	| 'viewpoint'
	| 'hut'
	| 'shelter'
	| 'restaurant'
	| 'cafe'
	/** Legacy "food" bucket - lumps restaurant + cafe + pub + fast_food. New
	 *  enrichments split into `restaurant`/`cafe`; this stays in the type set
	 *  so existing on-disk datasets continue to validate until they're
	 *  re-enriched. */
	| 'food'
	| 'atm'
	/** Drinking water: OSM amenity=drinking_water plus natural=spring. Rows
	 *  appear once the next scheduled enrichment run executes; until then the
	 *  type renders as an empty layer. */
	| 'water'
	/** Climbing crag / sport-climbing site (OSM sport=climbing). Opt-in and
	 *  off by default; renders as an empty layer until an enrichment run
	 *  (`POI_TYPES=crag npm run enrich-pois`) populates it. */
	| 'crag';

/** Canonical list of all known POI type values. Used as the single source
 *  of truth for default-enabled type sets in config.ts and stub.ts. */
export const KNOWN_POI_TYPES: readonly KnownPoiType[] = [
	'town',
	'settlement',
	'peak',
	'viewpoint',
	'hut',
	'shelter',
	'restaurant',
	'cafe',
	'food',
	'atm',
	'water',
	'crag',
] as const;

/** The type a POI id was built from (enrich-pois slugs `${type}-${name}-${osmId}`,
 *  e.g. `peak-dinara-26862787` -> `peak`), or null for an id of no known type. */
export function poiTypeFromId(id: string): KnownPoiType | null {
	return KNOWN_POI_TYPES.find((t) => id.startsWith(`${t}-`)) ?? null;
}

/** Default POI type set for new users. */
export const DEFAULT_POI_TYPES: readonly KnownPoiType[] = ['town', 'hut', 'shelter', 'food', 'water'];

export type PoiType = KnownPoiType | string;

export type WaterKind = 'tap' | 'spring';

export type WaterReliability = 'reliable' | 'seasonal' | 'unverified' | 'not_potable';

/** Water-source intelligence carried by water POIs. Derived from OSM tags at
 *  enrichment time by `classifyWater` in src/lib/water-intelligence.ts. */
export interface WaterInfo {
	/** Physical kind of source: a built tap/fountain or a natural spring. */
	kind: WaterKind;
	/** Reliability class derived from the OSM tags below. */
	reliability: WaterReliability;
	/** OSM seasonal=* was set and not "no". */
	seasonal?: boolean;
	/** OSM intermittent=* was set and not "no". */
	intermittent?: boolean;
	/** Normalized OSM drinking_water=* value ("treated" and friends map to
	 *  "conditional"). Absent when the tag is missing. */
	potable?: 'yes' | 'no' | 'conditional';
	/** Last on-the-ground survey (OSM check_date / survey:date), YYYY-MM-DD. */
	checkDate?: string;
}

export type ResupplyKind = 'grocery' | 'bakery' | 'pharmacy' | 'atm' | 'post' | 'bus' | 'fuel';

export interface ResupplyPlace {
	kind: ResupplyKind;
	name?: string;
	/** Raw OSM opening_hours value - free text, verify locally. */
	openingHours?: string;
}

/** Resupply amenities near a town/settlement, attached at enrichment time.
 *  Empty `places` means "checked, nothing found" - distinct from the field
 *  being absent (never checked), which renderers treat as "no data". */
export interface PoiResupply {
	/** ISO date the amenities were last fetched. */
	updated: string;
	places: ResupplyPlace[];
}

/** Hut/shelter lodging details from OSM tags (fee, reservation, operator,
 *  internet access). Fields are present only when the source tag exists. */
export interface HutInfo {
	/** OSM fee=yes/no. */
	fee?: 'yes' | 'no';
	/** OSM reservation=* (e.g. yes, required, recommended, members_only). */
	reservation?: string;
	/** OSM operator=* (the managing organisation). */
	operator?: string;
	/** OSM internet_access=* when not "no" (e.g. wlan, yes). */
	internetAccess?: string;
}

export interface PoiImage {
	/** Full-resolution image URL (typically a Commons file URL). */
	url: string;
	/** Pre-sized thumbnail URL (~600 px wide). Falls back to `url` when missing. */
	thumbUrl?: string;
	/** Human-readable credit line (e.g. "Photo by User:Foo"). Required for
	 *  CC-BY / CC-BY-SA content. */
	attribution?: string;
	/** Licence short code, e.g. "CC-BY-SA-4.0". */
	license?: string;
	/** Canonical page where the original file lives (Commons file page, etc.). */
	sourceUrl?: string;
}

export interface Poi {
	id: string;
	type: PoiType;
	name_en: string;
	name_hr: string;
	lat: number;
	lng: number;
	/** Cumulative SOBO km along the trail at the closest trail point. */
	trailKm: number;
	/** Great-circle distance from the POI to the closest trail point, in km.
	 *  0 means the trail passes through; larger values flag near-trail. */
	distanceFromTrailKm: number;
	population?: number | null;
	elevationM?: number | null;
	phone?: string;
	capacity?: number | null;
	season?: string;
	/** DEPRECATED legacy single image URL. Kept so older datasets keep working;
	 *  the renderer prefers `images[]` when present. */
	image?: string;
	/** Ordered photo gallery with attribution + licence metadata. The first
	 *  entry is the primary image. */
	images?: PoiImage[];
	wikipedia?: string;
	/** Wikipedia summary extracts baked at enrichment time (Phase 5). When
	 *  present, the popup renders them synchronously; when absent the
	 *  existing lazy-fetch path from `fetchWikipediaSummary` still runs. */
	summary_en?: string;
	summary_hr?: string;
	tags?: string[];
	url?: string;
	note_en?: string;
	note_hr?: string;
	/** Highest-quality data source the enricher recorded for this entry.
	 *  Order of precedence: `curated` > `hps` > `wikidata` > `osm`. The popup
	 *  renders a one-line provenance footer based on this field. */
	source?: 'osm' | 'wikidata' | 'hps' | 'curated';
	/** ISO date (YYYY-MM-DD) when the entry was last touched. */
	lastVerified?: string;
	/** Distance (metres) from the POI to the closest OSM `highway=*` way.
	 *  Set by the enricher's Pass 6 reachability filter. A small value means
	 *  the POI has a real road / path nearby; a large or absent value means
	 *  the POI is "stranded" (no OSM walking network within 300 m). */
	nearestHighwayM?: number;
	/** True if the POI's nearest highway is in the same connected component
	 *  of the OSM corridor highway graph as the trail polyline. False means
	 *  the road network around the POI is disconnected from the trail (the
	 *  classic "0.5 km haversine but other side of an unbridged river"
	 *  failure mode). Absent on POIs that predate Pass 6. */
	isReachable?: boolean;
	/** Straight-line distance (metres) to the nearest trail-side bus/train stop. */
	nearestPublicTransportM?: number;
	/** True when a trail-side PT stop rescues a failed walking reachability check. */
	isReachableViaPublicTransport?: boolean;
	/** Water-source intelligence (type "water" only). Derived at enrichment
	 *  time from OSM tags; absent on rows that predate the
	 *  water-intelligence pass. */
	water?: WaterInfo;
	/** Town/settlement only: nearby resupply amenities. */
	resupply?: PoiResupply;
	/** Hut/shelter only: lodging details (fee, reservation, operator, wifi) from OSM tags. */
	hutInfo?: HutInfo;
}

export interface PoisFile {
	lastUpdated: string;
	pois: Poi[];
}

/** POI types grouped into settings categories for visual hygiene in the
 *  Layers cluster. The renderer is type-agnostic - only the Settings UI
 *  uses this grouping. */
export const POI_TYPE_GROUPS: readonly { id: string; types: readonly KnownPoiType[] }[] = [
	{ id: 'places', types: ['town', 'settlement'] },
	{ id: 'landscape', types: ['peak', 'viewpoint', 'crag'] },
	{ id: 'stay', types: ['hut', 'shelter'] },
	{ id: 'services', types: ['restaurant', 'cafe', 'atm', 'water'] },
];

export function isKnownType(t: string): t is KnownPoiType {
	return (KNOWN_POI_TYPES as readonly string[]).includes(t);
}

/** Off-trail cap (km) at which a POI is still considered "in" a stage or
 *  nearby window. */
export const STAGE_POI_OFFTRAIL_KM = 5;

/** POI ids are token-like (alphanumeric, dot, dash, underscore). The one rule
 *  for ingestion (pois.ts), share links (share-url.ts) and shared trip state, so
 *  they agree on what a valid id is; it also keeps ids free of whitespace and
 *  CSS special characters, which PoiMarkers puts into selectors. */
export const POI_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
