/**
 * One small dialog that asks for a line of text — a playlist's name, a link
 * to import — and answers as a promise. Mounted once by the page, so any
 * menu item can ask without carrying a modal of its own.
 */
export interface PromptRequest {
    title: string;
    description?: string;
    label: string;
    placeholder?: string;
    initial?: string;
    confirm: string;
    /** `url` gets the URL keyboard on phones and skips autocapitalisation. */
    kind?: "text" | "url";
}

interface PromptState extends PromptRequest {
    id: number;
}

let resolver: ((value: string | null) => void) | null = null;

export function usePlaylistPrompt() {
    const request = useState<PromptState | null>("prompt:request", () => null);

    function ask(next: PromptRequest): Promise<string | null> {
        // A second question cancels the first rather than stacking dialogs.
        resolver?.(null);
        request.value = { ...next, id: (request.value?.id ?? 0) + 1 };
        return new Promise((resolve) => {
            resolver = resolve;
        });
    }

    function answer(value: string | null): void {
        const trimmed = value?.trim();
        resolver?.(trimmed ? trimmed : null);
        resolver = null;
        request.value = null;
    }

    return { request, ask, answer };
}
