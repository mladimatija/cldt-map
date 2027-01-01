/**
 * Root layout: global metadata, ThemeProvider. ServiceWorker lives in [locale] layout (inside ClientIntlProvider for i18n). Locale from next-intl middleware (x-next-intl-locale).
 */
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import React, { Suspense } from 'react';
import './globals.css';
import { getDefaultMapTileUrl } from '@/lib/config';
import { DISPLAY_BOOT_SCRIPT } from '@/lib/display-defaults';
import { siteMetadata } from '@/lib/metadata';
import ThemeProvider from '@/components/common/ThemeProvider';

export const viewport: Viewport = {
	themeColor: siteMetadata.themeColor,
	// The page draws to the screen's edges and keeps its controls clear of the
	// notch and the home indicator itself (the safe-area rules in theme.css).
	// Without it an installed app on an iPhone gets no insets to work with, and
	// the bottom controls sit under the home indicator.
	viewportFit: 'cover',
};

export const metadata: Metadata = {
	title: siteMetadata.title,
	description: siteMetadata.description,
	metadataBase: new URL(siteMetadata.url),
	manifest: '/manifest.webmanifest',
	icons: {
		icon: [
			{ url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
			{ url: '/favicon-16.png', sizes: '16x16', type: 'image/png' },
			{ url: '/cldt-logo.svg', type: 'image/svg+xml' },
		],
		apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
	},
	openGraph: {
		title: siteMetadata.title,
		description: siteMetadata.description,
		url: siteMetadata.url,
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
		title: siteMetadata.title,
		description: siteMetadata.description,
		images: [siteMetadata.ogImage],
		creator: siteMetadata.twitterUsername,
	},
};

/** Preconnect to OSM tile servers so the first map tile loads faster. */
const TILE_ORIGINS = [
	'https://a.tile.openstreetmap.org',
	'https://b.tile.openstreetmap.org',
	'https://c.tile.openstreetmap.org',
] as const;

function HtmlShell({
	lang,
	nonce,
	children,
}: {
	lang: string;
	/** The request's CSP nonce; without one (the Suspense fallback shell) the
	 *  boot script is left out, since the CSP would refuse it. */
	nonce?: string;
	children: React.ReactNode;
}): React.ReactElement {
	const lcpTileUrl = getDefaultMapTileUrl();
	return (
		// The boot script adds the display classes (dark, touch targets, text
		// size) to <html> before React hydrates, so its class differs from what
		// the server rendered: that difference is intended.
		<html suppressHydrationWarning className="h-full" lang={lang}>
			<head>
				{nonce && <script dangerouslySetInnerHTML={{ __html: DISPLAY_BOOT_SCRIPT }} nonce={nonce} />}
				{TILE_ORIGINS.map((origin) => (
					<link crossOrigin="" href={origin} key={origin} rel="preconnect" />
				))}
				{/* Tiles load with CORS, so the preload must too, or the map cannot reuse it. */}
				<link as="image" crossOrigin="" fetchPriority="high" href={lcpTileUrl} rel="preload" />
			</head>
			<body className="h-full bg-white font-sans text-base leading-relaxed antialiased">
				<ThemeProvider>{children}</ThemeProvider>
			</body>
		</html>
	);
}

async function LocaleHtml({ children }: { children: React.ReactNode }): Promise<React.ReactElement> {
	const headersList = await headers();
	const locale = headersList.get('x-next-intl-locale') ?? 'en';
	const nonce = headersList.get('x-nonce') ?? undefined;
	return (
		<HtmlShell lang={locale} nonce={nonce}>
			{children}
		</HtmlShell>
	);
}

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>): React.ReactElement {
	return (
		<Suspense fallback={<HtmlShell lang="en">{children}</HtmlShell>}>
			<LocaleHtml>{children}</LocaleHtml>
		</Suspense>
	);
}
