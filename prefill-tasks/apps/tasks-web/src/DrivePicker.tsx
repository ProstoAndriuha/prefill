import { useRef, useState } from "react";
import { vault } from "./crypto/client";
import { APP_ID } from "./base";

const sources = ["drive", "notes", "journal", "tasks"];
type Meta = {
  type: "file";
  name: string;
  mime: string;
  size: number;
  created: number;
  data: string;
  ext?: boolean;
  driveTrash?: number;
  fromDrive?: string;
};
type Remote = { id: string; ciphertext: string; deleted: boolean };
type Choice = { id: string; source: string; meta: Meta };

async function read<T>(source: string, path: string): Promise<T> {
  if (!sources.includes(source)) throw Error("Unknown app");
  const r = await fetch("/" + source + "/api/" + path);
  if (r.status === 404) throw Error("Missing record");
  if (!r.ok) throw Error("File unavailable");
  return r.json();
}

export async function driveRecord(source: string, id: string) {
  const row = await read<Remote>(source, "records/" + encodeURIComponent(id));
  const [value] = await vault.openRecords([row]);
  const rec = value as Meta;
  if (!rec || rec.driveTrash || rec.type !== "file") throw Error("File unavailable");
  return rec;
}
export async function driveBytes(source: string, id: string) {
  const rec = await driveRecord(source, id);
  if (!rec.ext) return Uint8Array.from(atob(rec.data), (c) => c.charCodeAt(0));
  const { url } = await read<{ url: string }>(source, "blobs/" + encodeURIComponent(id));
  const response = await fetch(url);
  if (!response.ok) throw Error("File unavailable");
  const plain = await vault.openBlob(id, new Uint8Array(await response.arrayBuffer()));
  if (!plain) throw Error("Could not decrypt file");
  return plain;
}

async function choices(source: string) {
  const out: Choice[] = [];
  let since = 0;
  for (;;) {
    const page = await read<{ records: Remote[]; next: number; more: boolean }>(source, "records?since=" + since + "&limit=50");
    const live = page.records.filter((r) => !r.deleted);
    const data = await vault.openRecords(live);
    data.forEach((v, i) => {
      const rec = v as Meta;
      if (rec?.type === "file" && !rec.driveTrash && !rec.fromDrive)
        out.push({
          id: live[i].id,
          source,
          meta: {
            type: "file",
            name: rec.name,
            mime: rec.mime,
            size: rec.size,
            created: rec.created,
            data: "",
            fromDrive: source,
          },
        });
    });
    if (!page.more) return out;
    since = page.next;
  }
}
const references = new WeakMap<File, Choice>();
export const reference = (file: File) => references.get(file);
export function DrivePicker({ pick, disabled }: { pick: (f: File) => void; disabled?: boolean }) {
  const [items, set] = useState<Choice[] | null>(null),
    [status, say] = useState(""),
    [q, search] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const query = q.toLowerCase();
  const matches = items?.filter((item) => item.meta.name.toLowerCase().includes(query)) ?? [];
  const noMatches = !!items?.length && matches.length === 0;

  async function load() {
    say("Opening Drive…");
    const results = await Promise.allSettled(sources.map(choices));
    const files = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    set(files);
    say(
      results.some((r) => r.status === "rejected")
        ? "Some apps are unavailable."
        : files.length
          ? ""
          : "No files in Drive yet.",
    );
  }
  return (
    <div className="col-span-full text-[13px]">
      <button
        type="button"
        className="w-full px-3 py-2 text-left hover:bg-side"
        disabled={disabled}
        onClick={() => (items ? set(null) : void load())}
      >
        Choose from Drive
      </button>
      {status && <p role="status">{status}</p>}
      {items && (
        <div className="max-h-52 overflow-auto border border-hair p-2">
          <input
            ref={input}
            className="w-full p-1"
            value={q}
            aria-label="Search files"
            placeholder="Search files"
            onChange={(e) => search(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between">
            <p role="status" className="px-1 text-muted">{noMatches ? "No matching files" : ""}</p>
            {noMatches && (
              <button
                type="button"
                className="p-2 underline hover:bg-side"
                onClick={() => {
                  search("");
                  input.current?.focus();
                }}
              >
                Clear search
              </button>
            )}
          </div>
          {matches.map((item) => (
            <button
              type="button"
              className="block w-full truncate p-2 text-left hover:bg-side"
              key={item.id}
              onClick={() => {
                const f = new File([], item.meta.name, { type: item.meta.mime });
                references.set(f, item);
                set(null);
                say("");
                pick(f);
              }}
            >
              {item.meta.name} · {item.source === APP_ID ? "This app" : item.source}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
