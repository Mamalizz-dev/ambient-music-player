/**
 * The listener's market — an ISO 3166-1 alpha-2 region — guessed from the
 * browser locale, so availability flags reflect where they actually are.
 */
export function currentMarket(): string | undefined {
    const locale = navigator.languages?.[0] ?? navigator.language;
    const region = locale?.split("-")[1];
    return region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : undefined;
}
