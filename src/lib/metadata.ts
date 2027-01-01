import type { Metadata } from 'next';

/**
 * Site metadata configuration
 * Used for SEO, social sharing, and site-wide defaults
 */
export const siteMetadata = {
	title: 'CLDT Map',
	titleTemplate: '%s',
	description: 'Interactive map of the Croatian Long Distance Trail (CLDT)',
	url: 'https://map.cldt.hr',
	authorName: 'Matija Culjak',
	authorUrl: 'https://matijaculjak.com',
	companyName: 'Croatian Long Distance Trail',
	companyShortName: 'CLDT',
	companyUrl: 'https://cldt.hr',
	githubUrl: 'https://github.com/mladimatija/cldt-map',
	twitterUsername: '',
	/** Link-preview image, 1200x630 PNG. A PNG because the platforms that draw
	 *  previews (messengers, social networks) do not render an SVG og:image. */
	ogImage: '/og-image.png',
	ogImageAlt: 'CLDT Map - interactive map of the Croatian Long Distance Trail',
	locale: 'en_US',
	themeColor: '#1a6986',
};

/**
 * Generate page metadata for consistent SEO and Open Graph.
 * Use for route-specific layouts (e.g., /about).
 */
export function generatePageMetadata(options: { title: string; description: string; path?: string }): Metadata {
	const { title, description, path } = options;
	const url = path ? `${siteMetadata.url}${path}` : siteMetadata.url;
	return {
		title,
		description,
		openGraph: {
			title,
			description,
			url,
			siteName: siteMetadata.title,
			images: [
				{
					url: siteMetadata.ogImage,
					width: 1200,
					height: 630,
					alt: siteMetadata.ogImageAlt,
				},
			],
			locale: siteMetadata.locale,
			type: 'website',
		},
		twitter: {
			card: 'summary_large_image',
			title,
			description,
			images: [siteMetadata.ogImage],
			creator: siteMetadata.twitterUsername,
		},
	};
}
