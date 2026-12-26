import { documentLibrary as store } from "./library.js";
import { syncSoon } from "./sync.js";

export const sizes = [25, 50, 100] as const;
export const styles = ["plain", "bold", "italic"] as const;
type Size = (typeof sizes)[number];
type Style = (typeof styles)[number];
export type Run = { text: string; size: Size; style: Style };
export type TypingData = {
  version: 1;
  runs: Run[];
  cursor: number;
  size: Size;
  style: Style;
};

export type TypedPage = { id: string; revision?: string };
export const currentDocument = store.currentId;
export const selectDocument = store.select;

export async function listDocuments() {
  return (await store.catalog())
    .map((row) => ({
      id: row.id,
      preview: new TextDecoder().decode(row.thumbnail),
      modified: row.modified,
    }))
    .sort((a, b) => b.modified - a.modified);
}
export async function getDocument(id: string) {
  const item = await store.picture(id);
  if (!item) return;
  const { data } = JSON.parse(new TextDecoder().decode(item.png));
  if (data?.version !== 1) throw Error("Unsupported typing document");
  return { id: item.id, revision: item.revision, data: data as TypingData };
}
export async function saveDocument(
  id: string,
  base: string | undefined,
  data: TypingData,
  preview: string,
) {
  const enc = new TextEncoder();
  const item = await store.save(
    {
      id,
      revision: crypto.randomUUID(),
      png: enc.encode(JSON.stringify({ data, preview: preview.slice(0, 150) }))
        .buffer,
      thumbnail: enc.encode(preview.slice(0, 150)).buffer,
      modified: Date.now(),
      pending: true,
    },
    base,
  );
  syncSoon();
  return { id: item.id, revision: item.revision };
}

type PagePreferences = Pick<TypingData, "cursor" | "size" | "style">;

export function documentPreferences(id: string): Partial<PagePreferences> {
  try {
    const prefs = JSON.parse(localStorage.getItem("toddlerbox-page:" + id) ?? "null");
    return {
      cursor: Number.isInteger(prefs?.cursor) && prefs.cursor >= 0 ? prefs.cursor : undefined,
      size: sizes.includes(prefs?.size) ? prefs.size : undefined,
      style: styles.includes(prefs?.style) ? prefs.style : undefined,
    };
  } catch {
    return {};
  }
}

export function saveDocumentPreferences(id: string, { cursor, size, style }: PagePreferences) {
  try {
    localStorage.setItem("toddlerbox-page:" + id, JSON.stringify({ cursor, size, style }));
  } catch {
    // Preferences are best-effort. Text durability belongs to the document store.
  }
}
