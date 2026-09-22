import type { MusicPlaylist, MusicProviderId, ParsedMusicUrl } from "#shared/types/music";
import type { PlaybackAdapter } from "~/types/player";
import { createSoundCloudAdapter, fetchSoundCloudPlaylist } from "~/utils/music/soundcloud";
import { createSpotifyAdapter, fetchSpotifyPlaylist } from "~/utils/music/spotify";

export interface MusicProviderDefinition {
    id: MusicProviderId;
    label: string;
    /** Brand-ish hue used only for the small provider badge. */
    badgeClass: string;
    icon: string;
    fetchPlaylist(parsed: ParsedMusicUrl): Promise<MusicPlaylist>;
    createAdapter(): PlaybackAdapter;
    /** True when the listener must authenticate before anything will play. */
    requiresAuth: boolean;
}

export const MUSIC_PROVIDERS: Record<MusicProviderId, MusicProviderDefinition> = {
    spotify: {
        id: "spotify",
        label: "Spotify",
        badgeClass: "text-emerald-300",
        icon: "i-lucide-audio-lines",
        fetchPlaylist: fetchSpotifyPlaylist,
        createAdapter: createSpotifyAdapter,
        requiresAuth: true,
    },
    soundcloud: {
        id: "soundcloud",
        label: "SoundCloud",
        badgeClass: "text-orange-300",
        icon: "i-lucide-cloud",
        fetchPlaylist: fetchSoundCloudPlaylist,
        createAdapter: createSoundCloudAdapter,
        requiresAuth: false,
    },
};

export function getProvider(id: MusicProviderId): MusicProviderDefinition {
    return MUSIC_PROVIDERS[id];
}
