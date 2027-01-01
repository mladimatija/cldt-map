'use client';

/**
 * Wraps the Leaflet map in a dynamic import and shows a loading spinner until the map is ready.
 * Uses a short minimum display time to avoid a flash of empty content.
 * Renders GPX load the error banner above the map, so it is visible when trail fetch fails.
 * Listens for toggleMapFullscreen custom event and syncs isMapFullscreen to the map store.
 */
import { useState, useEffect, useRef, ReactElement } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useMapStore } from '@/lib/store';
import { MAP_FULLSCREEN_TOGGLE_EVENT } from '@/lib/map-events';
import { preloadTrailOsmTagsForSavedStyle } from '@/hooks/useTrailOsmTagsFetch';
import { loadCroatiaBoundary } from '@/lib/croatia-boundary';

const Header = dynamic(() => import('@/components/layout/Header').then((mod) => mod.Header), { ssr: false });
const GPXLoadErrorBanner = dynamic(() => import('@/components/map/GPXLoadErrorBanner'), { ssr: false });
const TrailNoticesBanner = dynamic(
	() => import('@/components/map/TrailNoticesBanner').then((m) => ({ default: m.TrailNoticesBanner })),
	{ ssr: false },
);
const SevereWeatherBanner = dynamic(
	() => import('@/components/map/SevereWeatherBanner').then((m) => ({ default: m.SevereWeatherBanner })),
	{ ssr: false },
);
const SeasonalStatusBanner = dynamic(
	() => import('@/components/map/SeasonalStatusBanner').then((m) => ({ default: m.SeasonalStatusBanner })),
	{ ssr: false },
);
const SeasonalStatusFreshnessBanner = dynamic(
	() =>
		import('@/components/map/SeasonalStatusFreshnessBanner').then((m) => ({
			default: m.SeasonalStatusFreshnessBanner,
		})),
	{ ssr: false },
);
const SeasonalStatusModal = dynamic(
	() => import('@/components/map/SeasonalStatusModal').then((m) => ({ default: m.SeasonalStatusModal })),
	{ ssr: false },
);
const MineAreaBanner = dynamic(
	() => import('@/components/map/MineAreaBanner').then((m) => ({ default: m.MineAreaBanner })),
	{ ssr: false },
);
const OffRouteAlertBanner = dynamic(
	() => import('@/components/map/OffRouteAlertBanner').then((m) => ({ default: m.OffRouteAlertBanner })),
	{ ssr: false },
);

interface MapWrapperProps {
	locale?: string;
}

// Loading component with animation
function MapLoading({ text }: { text: string }): ReactElement {
	return (
		<div className="flex h-full w-full flex-col items-center justify-center bg-white dark:bg-[var(--bg-primary)]">
			<div className="relative mb-3 h-16 w-16">
				<div className="border-t-cldt-blue border-r-cldt-green border-b-cldt-blue border-l-cldt-green absolute top-0 left-0 h-full w-full animate-spin rounded-full border-4 motion-reduce:animate-none"></div>
				<div className="absolute top-[15%] left-[15%] h-[70%] w-[70%] rounded-full bg-white dark:bg-[var(--bg-primary)]"></div>
			</div>
			<p className="text-lg font-medium text-gray-600 dark:text-[var(--text-secondary)]">{text}</p>
		</div>
	);
}

function MapLoadingWithTranslation(): ReactElement {
	const t = useTranslations('mapWrapper');
	return <MapLoading text={t('initializingMap')} />;
}

const Map = dynamic(() => import('@/components/map/Map'), {
	ssr: false,
	loading: () => <MapLoadingWithTranslation />,
});

export default function MapWrapper(_props?: MapWrapperProps): ReactElement {
	const t = useTranslations('mapWrapper');
	const [isLoading, setIsLoading] = useState(true);
	const [loadingText, setLoadingText] = useState('');
	const mapContainerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		preloadTrailOsmTagsForSavedStyle();
		// Tile clipping (on by default) draws no base tiles until the outline is in.
		if (useMapStore.getState().showTileBoundary) void loadCroatiaBoundary();
	}, []);

	// Brief minimum loading time to avoid flash (reduced from 2.5s for better UX).
	// loadingText is set here (not in useState) to avoid SSR/client hydration mismatch.
	useEffect(() => {
		const initTimer = setTimeout(() => setLoadingText(t('initializingMap')), 0);
		const textUpdateTimer = setTimeout(() => setLoadingText(t('loadingMapData')), 300);
		const loadingTimer = setTimeout(() => setIsLoading(false), 600);
		return () => {
			clearTimeout(initTimer);
			clearTimeout(loadingTimer);
			clearTimeout(textUpdateTimer);
		};
	}, [t]);

	// Listen for fullscreen toggle (dispatched by ZoomControls) and sync store on fullscreenchange
	useEffect(() => {
		if (isLoading) return;
		const el = mapContainerRef.current;
		if (!el) return;

		const onFullscreenChange = (): void => {
			useMapStore.getState().setMapFullscreen(document.fullscreenElement === el);
		};

		const onToggleFullscreen = (): void => {
			if (document.fullscreenElement === el) {
				void document.exitFullscreen();
			} else {
				void el.requestFullscreen();
			}
		};

		document.addEventListener('fullscreenchange', onFullscreenChange);
		window.addEventListener(MAP_FULLSCREEN_TOGGLE_EVENT, onToggleFullscreen);
		return () => {
			document.removeEventListener('fullscreenchange', onFullscreenChange);
			window.removeEventListener(MAP_FULLSCREEN_TOGGLE_EVENT, onToggleFullscreen);
		};
	}, [isLoading]);

	// Show loading state
	if (isLoading) {
		return (
			<div className="relative h-full w-full">
				<Header />
				<MapLoading text={loadingText} />
			</div>
		);
	}

	return (
		<div className="relative flex h-full w-full flex-col">
			<GPXLoadErrorBanner />
			<TrailNoticesBanner />
			<MineAreaBanner />
			<OffRouteAlertBanner />
			<SevereWeatherBanner />
			<SeasonalStatusBanner />
			<SeasonalStatusFreshnessBanner />
			<div className="relative min-h-0 flex-1 bg-white dark:bg-[var(--bg-primary)]" ref={mapContainerRef}>
				{/* The logo lives in the map area, not the page shell, so the banner
				    stack above pushes it down with the map instead of covering it. */}
				<Header />
				<Map zoomSnap={0} />
			</div>
			<SeasonalStatusModal />
		</div>
	);
}
