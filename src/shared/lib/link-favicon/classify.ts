const DEFAULT_SITE_HOSTS = [
	'ikuma-t.com',
	'www.ikuma-t.com',
	'localhost',
	'127.0.0.1',
	'[::1]',
];

/**
 * Origin of an external http(s) link, or null when the link should not get a favicon.
 * Relative URLs, hashes, mailto, and this site's own hosts are internal.
 */
export const externalOrigin = (
	href: string,
	extraHosts: Iterable<string> = [],
): string | null => {
	let url: URL;
	try {
		url = href.startsWith('//') ? new URL(`https:${href}`) : new URL(href);
	} catch {
		return null;
	}

	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	if (url.username || url.password) return null;

	const hostname = url.hostname.toLowerCase();
	const hosts = new Set(
		[...DEFAULT_SITE_HOSTS, ...extraHosts].map((host) => host.toLowerCase()),
	);
	if (hosts.has(hostname)) return null;
	if (isNonPublicHost(hostname)) return null;

	return url.origin;
};

/** http(s) URL whose host is safe to request from the build machine. */
export const isFetchableUrl = (value: string): boolean => {
	try {
		const url = new URL(value);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
		if (url.username || url.password) return false;
		return !isNonPublicHost(url.hostname.toLowerCase());
	} catch {
		return false;
	}
};

const isNonPublicHost = (hostname: string): boolean => {
	const host = hostname.replace(/^\[|\]$/g, '');
	if (
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
		host === '0.0.0.0' ||
		host === '::1'
	) {
		return true;
	}

	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (!match) return false;

	const parts = match.slice(1).map(Number);
	if (parts.some((part) => part > 255)) return true;

	const a = parts[0] ?? 0;
	const b = parts[1] ?? 0;
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 169 && b === 254) return true;
	if (a === 192 && b === 168) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	return false;
};
