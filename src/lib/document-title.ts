/**
 * The browser tab's title while something is open on the map: the thing's
 * name, then the page's own title ("Vukovar | CLDT Map"). Several map tabs,
 * the task switcher and a screen reader's page announcement then say what
 * each one shows, not the site's name alone.
 *
 * The page's own title is whatever the document carries when nothing is
 * shown (the route's metadata), so the localized and per-route titles are
 * never duplicated here.
 */

const SEPARATOR = ' | ';
/** Long enough for any place name; a tab shows far less. */
const MAX_SUBJECT_LENGTH = 80;

let baseTitle = '';
/** Identifies the subject currently in the title; 0 when there is none. */
let currentToken = 0;
let lastToken = 0;
/** The title this module last wrote, to tell when something else changed it. */
let writtenTitle = '';

/**
 * Puts `subject` in front of the page title and returns the function that
 * takes it out again. A later subject replaces an earlier one, and the
 * earlier one's release function then does nothing, so the order in which
 * two popups report closing and opening does not matter.
 */
export function showInDocumentTitle(subject: string): () => void {
	if (typeof document === 'undefined') return () => {};
	const clean = subject.replace(/\s+/g, ' ').trim().slice(0, MAX_SUBJECT_LENGTH);
	if (!clean) return () => {};

	// The base is read when no subject is showing, or when the router has
	// set a title of its own since (a route change under an open popup).
	if (currentToken === 0 || document.title !== writtenTitle) baseTitle = document.title;
	const token = ++lastToken;
	currentToken = token;
	writtenTitle = `${clean}${SEPARATOR}${baseTitle}`;
	document.title = writtenTitle;

	return () => {
		if (currentToken !== token) return;
		currentToken = 0;
		// Left alone when something else has retitled the page meanwhile.
		if (document.title === writtenTitle) document.title = baseTitle;
	};
}
