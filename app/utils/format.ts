/** `225000` → `"3:45"`. Returns an em dash placeholder for unknown values. */
export function formatDuration(ms: number | undefined | null): string {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return "--:--";

    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const paddedSeconds = String(seconds).padStart(2, "0");
    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`;
    }
    return `${minutes}:${paddedSeconds}`;
}

/** Spoken form used for the progress slider's accessible value. */
export function describeDuration(ms: number | undefined | null): string {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return "unknown";
    const totalSeconds = Math.round(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (!minutes) return `${seconds} seconds`;
    return `${minutes} minute${minutes === 1 ? "" : "s"} ${seconds} second${seconds === 1 ? "" : "s"}`;
}

export function formatTrackCount(count: number): string {
    return `${count} ${count === 1 ? "track" : "tracks"}`;
}

/** Total playlist runtime, e.g. `"1 hr 24 min"`. */
export function formatTotalDuration(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const totalMinutes = Math.round(ms / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (!hours) return `${minutes} min`;
    return `${hours} hr ${minutes} min`;
}

export function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}
