'use client';

/**
 * Orchestrates map overlays (controls, trail, markers, elevation chart) and location init.
 * Requests permission and fetches the first location once the trail is loaded; syncs isLocating from store.
 */
import React, { Suspense, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { useMapStore, useStore, type MapStoreState, type StoreState } from '@/lib/store';
import { DEFAULT_PATH_OPTIONS } from '@/components/map/trail-route-constants';
import { useSevereWeatherFetch } from '@/hooks/useSevereWeatherFetch';
import { useMineAreasFetch } from '@/hooks/useMineAreasFetch';
import { useTrailJunctionsFetch } from '@/hooks/useTrailJunctionsFetch';
import { useCompletionAutoTrack } from '@/hooks/useCompletionAutoTrack';
import { useLocationTracking } from '@/hooks/useLocationTracking';
import { useSeasonalStatusFetch } from '@/hooks/useSeasonalStatusFetch';
import { useTrailOsmTagsFetch } from '@/hooks/useTrailOsmTagsFetch';
import { usePoisFetch } from '@/hooks/usePoisFetch';
import { usePanelListeners } from '@/hooks';
import { useWakeLock } from '@/hooks/useWakeLock';
import { syncPushAlertsLocale } from '@/lib/push-alerts';
import { ShareCopyToast } from '@/components/map/ShareCopyToast';
import { TileDownloadCompleteToast } from '@/components/map/TileDownloadCompleteToast';
import { ProgressMilestoneToast } from '@/components/map/ProgressMilestoneToast';
import { TripReplaceUndoToast } from '@/components/map/TripReplaceUndoToast';
import { MapAppearanceFilter } from '@/components/map/MapAppearanceFilter';
// Always on the map from the first frame: imported directly, so they arrive in
// this chunk instead of each costing a request of its own after it. dynamic()
// below is kept for what is large (the control rail, the chart) or only
// rendered once something is switched on.
import ZoomControls from '@/components/map/controls/MapControlsZoomControls';
import TrailRoute from '@/components/map/TrailRoute';
import SeasonalStatusTrailLayer from '@/components/map/SeasonalStatusTrailLayer';
import LocationControls from '@/components/map/controls/MapControlsLocationControls';
import MapMarkers from '@/components/map/MapMarkers';
import ShareUrlHandler from '@/components/map/ShareUrlHandler';
import { RulerHint } from '@/components/map/controls/RulerHint';
import { OfflineIndicator } from '@/components/map/OfflineIndicator';
import { DemoBanner } from '@/components/map/DemoBanner';
import { StaleCacheNotification } from '@/components/map/StaleCacheNotification';
import { DistanceRemainingOverlay } from '@/components/map/DistanceRemainingOverlay';
import { NavTargetOverlay } from '@/components/map/NavTargetOverlay';
import { NoticeMarkers } from '@/components/map/NoticeMarkers';
import SunsetSunriseMarkers from '@/components/map/SunsetSunriseMarkers';
import { TrailDistanceMarkers } from '@/components/map/TrailDistanceMarkers';
import { PoiMarkers } from '@/components/map/PoiMarkers';
import { UserWaypointMarkers } from '@/components/map/UserWaypointMarkers';
import StageBoundaryMarkers from '@/components/map/StageBoundaryMarkers';
import GpxImportDropzone from '@/components/map/GpxImportDropzone';
import ImportedTrackLayer from '@/components/map/ImportedTrackLayer';
import { CompletionOverlay } from '@/components/map/CompletionOverlay';
import MapKeyboardA11y from '@/components/map/MapKeyboardA11y';
import { TrailA11yLiveRegion } from '@/components/map/TrailA11yLiveRegion';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { Button } from '@/components/ui/Button';

function MapTrailLoadingFallback(): React.ReactElement {
	const t = useTranslations('mapWrapper');
	return <div className="map-loading">{t('loadingTrailData')}</div>;
}

const MapControls = dynamic(() => import('@/components/map/controls/MapControls'), { ssr: false });
const ShareTripImportDialog = dynamic(
	() => import('@/components/map/ShareTripImportDialog').then((m) => ({ default: m.ShareTripImportDialog })),
	{ ssr: false },
);
const ElevationChart = dynamic(() => import('@/components/charts/ElevationChart'), { ssr: false });
const CoachmarkTour = dynamic(
	() => import('@/components/map/CoachmarkTour').then((m) => ({ default: m.CoachmarkTour })),
	{ ssr: false },
);
const WaymarkedTrailsOverlay = dynamic(
	() => import('@/components/map/WaymarkedTrailsOverlay').then((m) => ({ default: m.WaymarkedTrailsOverlay })),
	{ ssr: false },
);
const TerrainOverlays = dynamic(
	() => import('@/components/map/TerrainOverlays').then((m) => ({ default: m.TerrainOverlays })),
	{ ssr: false },
);
const PoiImageLightbox = dynamic(
	() => import('@/components/map/PoiImageLightbox').then((m) => ({ default: m.PoiImageLightbox })),
	{ ssr: false },
);
const RadarOverlay = dynamic(() => import('@/components/map/RadarOverlay').then((m) => ({ default: m.RadarOverlay })), {
	ssr: false,
});
const RadarControls = dynamic(
	() => import('@/components/map/RadarControls').then((m) => ({ default: m.RadarControls })),
	{ ssr: false },
);
const SevereWeatherLayer = dynamic(
	() => import('@/components/map/SevereWeatherLayer').then((m) => ({ default: m.SevereWeatherLayer })),
	{ ssr: false },
);
const ProgressPreviewOverlay = dynamic(
	() => import('@/components/map/ProgressPreviewOverlay').then((m) => ({ default: m.ProgressPreviewOverlay })),
	{ ssr: false },
);
const JournalTrackHighlightOverlay = dynamic(
	() =>
		import('@/components/map/JournalTrackHighlightOverlay').then((m) => ({ default: m.JournalTrackHighlightOverlay })),
	{ ssr: false },
);
const MineAreaLayer = dynamic(
	() => import('@/components/map/MineAreaLayer').then((m) => ({ default: m.MineAreaLayer })),
	{ ssr: false },
);
const TrailJunctionLayer = dynamic(
	() => import('@/components/map/TrailJunctionLayer').then((m) => ({ default: m.TrailJunctionLayer })),
	{ ssr: false },
);
const TrailScrubber = dynamic(
	() => import('@/components/charts/TrailScrubber').then((m) => ({ default: m.TrailScrubber })),
	{ ssr: false },
);

/** Hides a map layer that throws instead of blanking the whole map; the error
 *  is still logged by ErrorBoundary. */
function MapLayerBoundary({ name, children }: { name: string; children: React.ReactNode }): React.ReactElement {
	return (
		<ErrorBoundary fallback={null} name={name}>
			{children}
		</ErrorBoundary>
	);
}

/** Compact stand-in for the control rail when it crashes, so the map stays usable. */
function MapControlsErrorFallback(): React.ReactElement {
	const t = useTranslations('error');
	return (
		<div className="z-controls absolute top-2 right-2 max-w-60 rounded-md bg-white p-3 text-sm shadow-lg dark:bg-[var(--bg-secondary)] dark:text-[var(--text-primary)]">
			<p className="mb-2">{t('somethingWentWrong')}</p>
			<Button size="sm" variant="primary" onClick={() => window.location.reload()}>
				{t('refreshPage')}
			</Button>
		</div>
	);
}

export default function MapContent(): React.ReactElement {
	// Gates the first location request; a ref, as nothing renders it.
	const initialLocationFetchedRef = useRef(false);
	const isLocating = useMapStore((state: MapStoreState) => state.isLocating);
	// Presence only: subscribing to the fix itself would re-render the whole map
	// subtree on every published GPS fix.
	const hasUserLocation = useMapStore((state: MapStoreState) => state.userLocation !== null);
	const fakeUserLocationEnabled = useMapStore((state: MapStoreState) => state.fakeUserLocationEnabled);
	const gpxLoaded = useStore((state: StoreState) => state.gpxLoaded);
	const tourActive = useMapStore((state: MapStoreState) => state.tourActive);
	const permissionStatus = useMapStore((state: MapStoreState) => state.permissionStatus);
	const initLocationService = useMapStore((state: MapStoreState) => state.initLocationService);
	const requestLocationPermission = useMapStore((state: MapStoreState) => state.requestLocationPermission);
	const liveTrackingEnabled = useMapStore((state: MapStoreState) => state.liveTrackingEnabled);

	useSevereWeatherFetch();
	useMineAreasFetch();
	useTrailJunctionsFetch();
	useLocationTracking();
	useCompletionAutoTrack();
	useSeasonalStatusFetch();
	useTrailOsmTagsFetch();
	usePoisFetch();
	// Keep the screen awake while actively tracking, when the user opted in.
	// Battery saver wins over the wake lock since its whole point is saving power.
	const keepScreenOn = useMapStore((state: MapStoreState) => state.keepScreenOn);
	const batterySaverModeForWakeLock = useMapStore((state: MapStoreState) => state.batterySaverMode);
	useWakeLock(keepScreenOn && !batterySaverModeForWakeLock && permissionStatus === 'granted' && hasUserLocation);
	// Coordinates mutual-exclusion close behavior for every panel that
	// registers via `usePanel` (map controls + base map dropdown).
	usePanelListeners();

	// Trail-alert notifications are written in the UI language; keep the
	// server's copy of it current when the language changes.
	const locale = useLocale();
	const pushAlertsEnabled = useMapStore((state: MapStoreState) => state.pushAlertsEnabled);
	useEffect(() => {
		if (pushAlertsEnabled) void syncPushAlertsLocale(locale);
	}, [pushAlertsEnabled, locale]);

	// Initialize location service once when the component mounts
	useEffect(() => {
		if (typeof window === 'undefined') {
			return;
		}
		initLocationService();
	}, [initLocationService]);

	// Check permission and request location, optionally prompting the user
	const checkAndRequestLocation = useCallback(
		async (prompt = false): Promise<void> => {
			if (typeof window === 'undefined') {
				return;
			}
			try {
				if (prompt) {
					await requestLocationPermission();
				}
			} catch (error) {
				console.error('Error checking/requesting location permission:', error);
			}
		},
		[requestLocationPermission],
	);

	// Request location permission when map and trail data have loaded (skip when fake location is enabled)
	useEffect(() => {
		if (fakeUserLocationEnabled) {
			initialLocationFetchedRef.current = true;
			return;
		}
		if (permissionStatus === 'denied') {
			return;
		}
		if (gpxLoaded && permissionStatus !== undefined && !initialLocationFetchedRef.current) {
			if (permissionStatus === 'granted') {
				// The live watch delivers the first fix; a one-off request would ask twice.
				if (!liveTrackingEnabled) {
					const getCurrentLocation = useMapStore.getState().getCurrentLocation;
					void getCurrentLocation();
				}
				initialLocationFetchedRef.current = true;
			} else if (permissionStatus === null) {
				void checkAndRequestLocation(true);
			}
		}
	}, [fakeUserLocationEnabled, gpxLoaded, permissionStatus, checkAndRequestLocation, liveTrackingEnabled]);

	// Fetch once when permission is newly granted and live tracking is off (the
	// watch covers it otherwise; skip when fake location is enabled)
	useEffect(() => {
		if (fakeUserLocationEnabled || liveTrackingEnabled) {
			return;
		}
		if (permissionStatus !== 'granted') {
			return;
		}
		if (!hasUserLocation && !isLocating && gpxLoaded && !initialLocationFetchedRef.current) {
			const getCurrentLocation = useMapStore.getState().getCurrentLocation;
			void getCurrentLocation();
			initialLocationFetchedRef.current = true;
		}
	}, [fakeUserLocationEnabled, liveTrackingEnabled, permissionStatus, hasUserLocation, isLocating, gpxLoaded]);

	return (
		<>
			<MapLayerBoundary name="TrailA11yLiveRegion">
				<TrailA11yLiveRegion />
			</MapLayerBoundary>
			<MapLayerBoundary name="MapKeyboardA11y">
				<MapKeyboardA11y />
			</MapLayerBoundary>
			<MapLayerBoundary name="DemoBanner">
				<DemoBanner />
			</MapLayerBoundary>
			<MapLayerBoundary name="OfflineIndicator">
				<OfflineIndicator />
			</MapLayerBoundary>
			<MapLayerBoundary name="StaleCacheNotification">
				<StaleCacheNotification />
			</MapLayerBoundary>
			<MapLayerBoundary name="ShareCopyToast">
				<ShareCopyToast />
			</MapLayerBoundary>
			<MapLayerBoundary name="TileDownloadCompleteToast">
				<TileDownloadCompleteToast />
			</MapLayerBoundary>
			<MapLayerBoundary name="ProgressMilestoneToast">
				<ProgressMilestoneToast />
			</MapLayerBoundary>
			<MapLayerBoundary name="TripReplaceUndoToast">
				<TripReplaceUndoToast />
			</MapLayerBoundary>
			<MapLayerBoundary name="GpxImportDropzone">
				<GpxImportDropzone />
			</MapLayerBoundary>
			<MapLayerBoundary name="DistanceRemainingOverlay">
				<DistanceRemainingOverlay />
			</MapLayerBoundary>
			<MapLayerBoundary name="NavTargetOverlay">
				<NavTargetOverlay />
			</MapLayerBoundary>
			{tourActive && (
				<MapLayerBoundary name="CoachmarkTour">
					<CoachmarkTour />
				</MapLayerBoundary>
			)}
			<MapLayerBoundary name="ShareUrlHandler">
				<ShareUrlHandler />
			</MapLayerBoundary>
			<MapLayerBoundary name="ShareTripImportDialog">
				<ShareTripImportDialog />
			</MapLayerBoundary>
			<MapLayerBoundary name="RadarOverlay">
				<RadarOverlay />
			</MapLayerBoundary>
			<MapLayerBoundary name="WaymarkedTrailsOverlay">
				<WaymarkedTrailsOverlay />
			</MapLayerBoundary>
			<MapLayerBoundary name="TerrainOverlays">
				<TerrainOverlays />
			</MapLayerBoundary>
			<MapLayerBoundary name="MapAppearanceFilter">
				<MapAppearanceFilter />
			</MapLayerBoundary>
			<Suspense fallback={<MapTrailLoadingFallback />}>
				<MapLayerBoundary name="TrailRoute">
					<TrailRoute pathOptions={DEFAULT_PATH_OPTIONS} />
				</MapLayerBoundary>
			</Suspense>
			<MapLayerBoundary name="SeasonalStatusTrailLayer">
				<SeasonalStatusTrailLayer />
			</MapLayerBoundary>
			<MapLayerBoundary name="ImportedTrackLayer">
				<ImportedTrackLayer />
			</MapLayerBoundary>
			<MapLayerBoundary name="TrailDistanceMarkers">
				<TrailDistanceMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="PoiMarkers">
				<PoiMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="UserWaypointMarkers">
				<UserWaypointMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="PoiImageLightbox">
				<PoiImageLightbox />
			</MapLayerBoundary>
			<MapLayerBoundary name="MapMarkers">
				<MapMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="SunsetSunriseMarkers">
				<SunsetSunriseMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="StageBoundaryMarkers">
				<StageBoundaryMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="NoticeMarkers">
				<NoticeMarkers />
			</MapLayerBoundary>
			<MapLayerBoundary name="SevereWeatherLayer">
				<SevereWeatherLayer />
			</MapLayerBoundary>
			<MapLayerBoundary name="MineAreaLayer">
				<MineAreaLayer />
			</MapLayerBoundary>
			<MapLayerBoundary name="TrailJunctionLayer">
				<TrailJunctionLayer />
			</MapLayerBoundary>
			<MapLayerBoundary name="CompletionOverlay">
				<CompletionOverlay />
			</MapLayerBoundary>
			<MapLayerBoundary name="ProgressPreviewOverlay">
				<ProgressPreviewOverlay />
			</MapLayerBoundary>
			<MapLayerBoundary name="JournalTrackHighlightOverlay">
				<JournalTrackHighlightOverlay />
			</MapLayerBoundary>
			<ErrorBoundary fallback={<MapControlsErrorFallback />} name="MapControls">
				<MapControls />
			</ErrorBoundary>
			<MapLayerBoundary name="RulerHint">
				<RulerHint />
			</MapLayerBoundary>
			<MapLayerBoundary name="ZoomControls">
				<ZoomControls />
			</MapLayerBoundary>
			<MapLayerBoundary name="LocationControls">
				<LocationControls checkPermission={checkAndRequestLocation} />
			</MapLayerBoundary>
			<div className="z-map-overlay absolute right-16 bottom-2 left-16 mx-2 flex flex-col gap-1 sm:mx-0">
				<MapLayerBoundary name="RadarControls">
					<RadarControls />
				</MapLayerBoundary>
				<MapLayerBoundary name="TrailScrubber">
					<TrailScrubber />
				</MapLayerBoundary>
				<MapLayerBoundary name="ElevationChart">
					<ElevationChart className="shadow-lg" />
				</MapLayerBoundary>
			</div>
		</>
	);
}
