import type { MusicPlaylist, MusicTrack } from "#shared/types/music";
import {
    normalizeSpotifyAlbum,
    normalizeSpotifyArtist,
    normalizeSpotifyPlaylist,
    normalizeSpotifySingle,
    normalizeSpotifyTrack,
    type SpotifyAlbumObject,
    type SpotifyArtistObject,
    type SpotifyPlaylistObject,
    type SpotifyTrackObject,
} from "#shared/music/normalizeSpotify";
import {
    getAppAccessToken,
    normalizeMarket,
    SPOTIFY_API,
    SpotifyNotConfiguredError,
    toSpotifyError,
} from "~~/server/utils/spotify";

/** Hard ceiling so one enormous playlist cannot stall the request. */
const MAX_TRACKS = 500;
const PAGE_SIZE = 50;

const PLAYLIST_FIELDS = [
    "id",
    "name",
    "description",
    "images",
    "owner(display_name)",
    "external_urls",
    "tracks(total)",
].join(",");

const ITEM_FIELDS = [
    "total",
    "next",
    "items(is_local,track(id,uri,type,name,duration_ms,is_playable,restrictions,external_urls,artists(name,external_urls),album(name,images)))",
].join(",");

interface PlaylistItemsPage {
    total?: number;
    next?: string | null;
    items?: Array<{ is_local?: boolean; track?: SpotifyTrackObject | null }>;
}

interface AlbumTracksPage {
    next?: string | null;
    items?: SpotifyTrackObject[];
}

export default defineEventHandler(async (event): Promise<MusicPlaylist> => {
    const query = getQuery(event);
    const id = typeof query.id === "string" ? query.id : "";
    const kind =
        query.kind === "album" || query.kind === "track" || query.kind === "artist"
            ? query.kind
            : "playlist";
    const market = normalizeMarket(query.market);

    if (!/^[A-Za-z0-9]{22}$/.test(id)) {
        throw createError({
            statusCode: 400,
            statusMessage: "That does not look like a Spotify link",
            data: { code: "invalid-url" },
        });
    }

    let token: string;
    try {
        token = await getAppAccessToken(event);
    } catch (error) {
        if (error instanceof SpotifyNotConfiguredError) {
            throw createError({
                statusCode: 501,
                statusMessage: "Spotify is not configured on this server",
                data: { code: "not-configured" },
            });
        }
        return toSpotifyError(error);
    }

    const authorized = { Authorization: `Bearer ${token}` };
    const marketParam = market ? { market } : {};

    try {
        if (kind === "track") {
            const track = await $fetch<SpotifyTrackObject>(`${SPOTIFY_API}/tracks/${id}`, {
                headers: authorized,
                query: marketParam,
            });
            return normalizeSpotifySingle(track);
        }

        if (kind === "artist") {
            const [artist, top] = await Promise.all([
                $fetch<SpotifyArtistObject>(`${SPOTIFY_API}/artists/${id}`, {
                    headers: authorized,
                }),
                // `market` is required here, unlike everywhere else.
                $fetch<{ tracks?: SpotifyTrackObject[] }>(
                    `${SPOTIFY_API}/artists/${id}/top-tracks`,
                    { headers: authorized, query: { market: market ?? "US" } },
                ),
            ]);
            return normalizeSpotifyArtist(artist, top.tracks ?? []);
        }

        if (kind === "album") {
            const album = await $fetch<SpotifyAlbumObject>(
                `${SPOTIFY_API}/albums/${id}`,
                { headers: authorized, query: marketParam },
            );

            const raw: SpotifyTrackObject[] = [];
            let offset = 0;
            let hasMore = true;

            while (hasMore && raw.length < MAX_TRACKS) {
                const page = await $fetch<AlbumTracksPage>(
                    `${SPOTIFY_API}/albums/${id}/tracks`,
                    {
                        headers: authorized,
                        query: { limit: PAGE_SIZE, offset, ...marketParam },
                    },
                );
                raw.push(...(page.items ?? []));
                hasMore = Boolean(page.next);
                offset += PAGE_SIZE;
            }

            return normalizeSpotifyAlbum(
                album,
                raw,
                `https://open.spotify.com/album/${id}`,
            );
        }

        const playlist = await $fetch<SpotifyPlaylistObject>(
            `${SPOTIFY_API}/playlists/${id}`,
            { headers: authorized, query: { fields: PLAYLIST_FIELDS, ...marketParam } },
        );

        const tracks: MusicTrack[] = [];
        let offset = 0;
        let hasMore = true;

        while (hasMore && tracks.length < MAX_TRACKS) {
            const page = await $fetch<PlaylistItemsPage>(
                `${SPOTIFY_API}/playlists/${id}/tracks`,
                {
                    headers: authorized,
                    query: {
                        fields: ITEM_FIELDS,
                        limit: PAGE_SIZE,
                        offset,
                        ...marketParam,
                    },
                },
            );

            for (const item of page.items ?? []) {
                if (!item.track) continue;
                const normalized = normalizeSpotifyTrack({
                    ...item.track,
                    is_local: item.is_local ?? item.track.is_local,
                });
                if (normalized) tracks.push(normalized);
            }

            hasMore = Boolean(page.next);
            offset += PAGE_SIZE;
        }

        return normalizeSpotifyPlaylist(
            playlist,
            tracks,
            `https://open.spotify.com/playlist/${id}`,
        );
    } catch (error) {
        // Errors we raised ourselves already carry user-facing copy.
        if ((error as { data?: { code?: string } })?.data?.code) throw error;
        return toSpotifyError(error);
    }
});
