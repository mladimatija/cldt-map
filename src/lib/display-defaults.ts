/**
 * The display settings a first visit starts with (dark mode, large touch
 * targets, UI text size), and the script that applies the current ones before
 * the page paints.
 *
 * Defaults: a deployment may fix each one with its NEXT_PUBLIC_DEFAULT_*
 * variable. Left unset, the device decides: dark mode follows the system's
 * colour scheme, and a touch screen (a coarse pointer) starts with large touch
 * targets, because a hiker's phone outdoors is where 32 px buttons are
 * hardest to hit. These are starting values
 * only: the store persists whatever is in effect, so the settings panel's
 * switches decide from the first change on, and a device that already has
 * stored settings keeps them.
 *
 * Dependency-light on purpose (ui-text-scale only): imported by the store and
 * by the root layout.
 */
import { isUiTextScale, uiTextScaleClass, UI_TEXT_SCALES, type UiTextScale } from './ui-text-scale';

/** localStorage key of the persisted map store (map-store.ts). */
export const MAP_STORE_STORAGE_KEY = 'cldt-map-storage';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const COARSE_POINTER_QUERY = '(pointer: coarse)';

function envFlag(value: string | undefined): boolean | null {
	if (value === 'true' || value === '1') return true;
	if (value === 'false' || value === '0') return false;
	return null;
}

/** What the deployment fixes; null where the device decides. */
const ENV_DARK_MODE = envFlag(process.env.NEXT_PUBLIC_DEFAULT_DARK_MODE);
const ENV_LARGE_TOUCH_TARGETS = envFlag(process.env.NEXT_PUBLIC_DEFAULT_LARGE_TOUCH_TARGETS);
const ENV_UI_TEXT_SCALE: UiTextScale | null = isUiTextScale(process.env.NEXT_PUBLIC_DEFAULT_UI_TEXT_SCALE)
	? process.env.NEXT_PUBLIC_DEFAULT_UI_TEXT_SCALE
	: null;

/** <html> class per text size, as ThemeProvider applies them. */
const SCALE_CLASSES: Record<string, string> = Object.fromEntries(
	UI_TEXT_SCALES.flatMap((scale) => {
		const cls = uiTextScaleClass(scale);
		return cls ? [[scale, cls]] : [];
	}),
);

function mediaMatches(query: string): boolean {
	return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

/** False on the server, where there is no device to ask. */
export function defaultDarkMode(): boolean {
	return ENV_DARK_MODE ?? mediaMatches(DARK_QUERY);
}

export function defaultLargeTouchTargets(): boolean {
	return ENV_LARGE_TOUCH_TARGETS ?? mediaMatches(COARSE_POINTER_QUERY);
}

/** The text size has no device rule: on a phone the Large size already
 *  crowds the elevation card, so it stays a choice (Settings > Display). */
export function defaultUiTextScale(): UiTextScale {
	return ENV_UI_TEXT_SCALE ?? 'default';
}

/**
 * Inline script for <head>: puts the display classes on <html> before the
 * first paint, from the stored settings or, without any, from the same
 * defaults as above. Without it the server-rendered page is always light and
 * unscaled, and stays so until the app has downloaded, hydrated and run
 * ThemeProvider's effects: a white flash for everyone in dark mode, and a
 * jump in size for everyone with larger text. ThemeProvider keeps the classes
 * in step afterwards; the two must agree on the class names.
 *
 * Plain ES5 in one expression, no dependencies: it runs before anything else
 * and must never throw into the page.
 */
export const DISPLAY_BOOT_SCRIPT = `(function(){try{
var d=document.documentElement,s={};
try{s=(JSON.parse(localStorage.getItem(${JSON.stringify(MAP_STORE_STORAGE_KEY)})||'{}')||{}).state||{}}catch(e){}
var m=function(q){return !!(window.matchMedia&&window.matchMedia(q).matches)};
var envDark=${JSON.stringify(ENV_DARK_MODE)},envTouch=${JSON.stringify(ENV_LARGE_TOUCH_TARGETS)},envScale=${JSON.stringify(ENV_UI_TEXT_SCALE)};
var coarse=m(${JSON.stringify(COARSE_POINTER_QUERY)});
var dark=typeof s.darkMode==='boolean'?s.darkMode:(envDark===null?m(${JSON.stringify(DARK_QUERY)}):envDark);
var touch=typeof s.largeTouchTargets==='boolean'?s.largeTouchTargets:(envTouch===null?coarse:envTouch);
var scales=${JSON.stringify(UI_TEXT_SCALES)};
var scale=scales.indexOf(s.uiTextScale)>=0?s.uiTextScale:(envScale||'default');
if(dark)d.classList.add('dark');
if(touch)d.classList.add('large-touch-targets');
var cls=${JSON.stringify(SCALE_CLASSES)}[scale];if(cls)d.classList.add(cls);
}catch(e){}})();`;
