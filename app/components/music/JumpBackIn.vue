<script setup lang="ts">
import type { MusicProviderId, MusicTrack } from "#shared/types/music";
import { MUSIC_PROVIDERS } from "~/utils/music/providers";

/*
 * The first screen's shortcut back to what the listener already has: their
 * playlists and the links they opened, so nobody pastes the same link twice.
 * Storage is read after hydration, so this fills in a moment after load.
 */

interface Tile {
    key: string;
    title: string;
    subtitle: string;
    tracks: MusicTrack[];
    artworkUrl?: string;
    liked?: boolean;
    provider?: MusicProviderId;
    round?: boolean;
    play: () => Promise<boolean>;
}

const MAX_TILES = 6;

const library = useLibrary();
const player = useMusicPlayer();
const actions = useTrackActions();
const busy = ref<string | null>(null);

onMounted(() => library.ensureLoaded());

const tiles = computed<Tile[]>(() => {
    const list: Tile[] = [];

    if (library.liked.value.length) {
        list.push({
            key: "liked",
            title: "Liked songs",
            subtitle: `${library.liked.value.length} songs`,
            tracks: [],
            liked: true,
            play: () =>
                player.playTracks(library.liked.value, {
                    title: "Liked songs",
                    origin: { type: "liked" },
                }),
        });
    }

    const playlists = [...library.playlists.value]
        .filter((playlist) => playlist.tracks.length)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    for (const playlist of playlists.slice(0, 3)) {
        list.push({
            key: playlist.id,
            title: playlist.title,
            subtitle: `${playlist.tracks.length} tracks`,
            tracks: playlist.tracks,
            play: () =>
                player.playTracks(playlist.tracks, {
                    title: playlist.title,
                    origin: { type: "library", playlistId: playlist.id },
                }),
        });
    }

    for (const source of library.sources.value) {
        if (list.length >= MAX_TILES) break;
        list.push({
            key: source.url,
            title: source.title,
            subtitle: MUSIC_PROVIDERS[source.provider].label,
            tracks: [],
            artworkUrl: source.artworkUrl,
            provider: source.provider,
            round: source.kind === "artist",
            play: () => player.loadPlaylistUrl(source.url, { autoplay: true }),
        });
    }

    return list.slice(0, MAX_TILES);
});

async function open(tile: Tile): Promise<void> {
    busy.value = tile.key;
    const ok = await tile.play();
    busy.value = null;
    if (!ok && player.loadError.value) {
        actions.reportError(player.loadError.value);
        player.loadError.value = null;
    }
}
</script>

<template>
    <section v-if="tiles.length" aria-label="Jump back in" class="w-full">
        <p class="mb-3 text-[11px] font-medium tracking-[0.2em] text-white/35 uppercase">
            Jump back in
        </p>
        <ul class="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <li v-for="tile in tiles" :key="tile.key">
                <button
                    type="button"
                    class="group flex w-full items-center gap-3 rounded-xl bg-white/[0.04] p-2 text-left ring-1 ring-white/[0.06] transition-colors hover:bg-white/[0.08]"
                    :disabled="busy === tile.key"
                    :aria-label="`Play ${tile.title}`"
                    @click="open(tile)"
                >
                    <div class="relative w-10 shrink-0">
                        <div
                            v-if="tile.artworkUrl"
                            class="aspect-square w-full overflow-hidden bg-white/[0.06]"
                            :class="tile.round ? 'rounded-full' : 'rounded-md'"
                        >
                            <img :src="tile.artworkUrl" alt="" class="size-full object-cover" loading="lazy" />
                        </div>
                        <MusicBrowseCover v-else :tracks="tile.tracks" :liked="tile.liked" />
                        <div
                            class="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100"
                            :class="[busy === tile.key && 'opacity-100', tile.round ? 'rounded-full' : 'rounded-md']"
                        >
                            <UIcon
                                :name="busy === tile.key ? 'i-lucide-loader-circle' : 'i-lucide-play'"
                                class="size-4 text-white"
                                :class="busy === tile.key && 'animate-spin'"
                            />
                        </div>
                    </div>
                    <span class="min-w-0">
                        <span class="block truncate text-[13px] font-medium text-white/90">{{ tile.title }}</span>
                        <span class="block truncate text-[11.5px] text-white/40">{{ tile.subtitle }}</span>
                    </span>
                </button>
            </li>
        </ul>
    </section>
</template>
