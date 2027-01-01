'use client';

import React from 'react';
import { IoCloseOutline } from 'react-icons/io5';
import { useTranslations } from 'next-intl';
import { useMapStore, type MapStoreState } from '@/lib/store';

/**
 * Close button for a control panel shown as a bottom sheet (phones: see
 * `.map-panel-sheet` in theme.css). As a sheet the panel covers the rail
 * button that opened it, so "tap the button again" is no longer a way out and
 * the sheet needs one of its own. Hidden wherever the panel is a popover
 * beside the rail. Render it as the panel's first child: the sheet styles
 * leave room for it beside whatever follows (the title).
 */
export function MapControlSheetClose(): React.ReactElement {
	const t = useTranslations('common');
	const closePanel = useMapStore((state: MapStoreState) => state.closePanel);
	return (
		<button aria-label={t('close')} className="map-panel-sheet-close" type="button" onClick={closePanel}>
			<IoCloseOutline aria-hidden className="h-5 w-5" />
		</button>
	);
}
