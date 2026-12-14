// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
    compatibilityDate: "2025-07-15",
    devtools: { enabled: true },
    modules: ["@nuxt/ui", "@vueuse/nuxt"],

    css: ["~/assets/css/tailwind.css"],

    app: {
        head: {
            title: "Ambient — immersive playlist player",
            htmlAttrs: { lang: "en", class: "dark" },
            meta: [
                { charset: "utf-8" },
                {
                    name: "viewport",
                    content:
                        "width=device-width, initial-scale=1, viewport-fit=cover",
                },
                {
                    name: "description",
                    content:
                        "Bring a Spotify or SoundCloud playlist into an atmosphere that reacts to what is playing.",
                },
                { name: "theme-color", content: "#08080a" },
            ],
            link: [
                { rel: "preconnect", href: "https://i.scdn.co" },
                { rel: "preconnect", href: "https://i1.sndcdn.com" },
            ],
        },
    },

    colorMode: { preference: "dark", fallback: "dark" },

    /*
     * One small hand-rolled collection: the Spotify mark, and a filled heart
     * Lucide does not draw. Pulling in a brand icon package for one mark
     * cost 1.9 MB gzipped — the whole set ships, not the icon you used.
     */
    icon: {
        customCollections: [{ prefix: "brand", dir: "./app/assets/icons" }],
    },

    /*
     * Spotify refuses `localhost` as an OAuth redirect target and requires the
     * explicit loopback IP, so the dev server has to answer on that exact
     * origin. Nuxt otherwise binds IPv6 loopback, leaving `http://127.0.0.1`
     * — the URI you register with Spotify — unreachable.
     *
     * `localhost` and `127.0.0.1` are different origins and the dev server
     * only serves one, so this deliberately picks the one Spotify accepts.
     * Use the URL Nuxt prints, not `localhost`.
     */
    devServer: { host: "127.0.0.1" },

    // Self-hosted by @nuxt/fonts (bundled with Nuxt UI) — no third-party
    // stylesheet, no layout shift from a late-arriving webfont.
    fonts: {
        families: [
            { name: "Geist", provider: "google", weights: [400, 500, 600, 700] },
            { name: "Geist Mono", provider: "google", weights: [400, 500] },
        ],
        defaults: { subsets: ["latin"] },
    },

    runtimeConfig: {
        // Server-only. Never expose this to the client.
        spotifyClientSecret: "",
        // Server-only. YouTube Data API key — the only way to list a playlist.
        youtubeApiKey: "",
        public: {
            // Public by design: required by the Authorization Code + PKCE flow.
            spotifyClientId: "",
        },
    },

    nitro: {
        routeRules: {
            "/api/music/**": { cors: false },
        },
    },

    future: { compatibilityVersion: 4 },
});
