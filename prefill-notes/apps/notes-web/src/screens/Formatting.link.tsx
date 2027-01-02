import type { Editor } from "@tiptap/react";
import { useState } from "react";
import { Dialog } from "./Dialog";

export function WebLink({ editor: e, close }: { editor: Editor; close: () => void }) {
  const [url, setUrl] = useState<string>(e.getAttributes("link").href ?? "");
  const [copied, setCopied] = useState("");
  const href = url.trim();
  const valid = URL.canParse(href) && ["http:", "https:", "mailto:"].includes(new URL(href).protocol);
  return (
    <Dialog title="Web link" close={close}>
      <form
        className="space-y-4 p-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!valid) return;
          const chain = e.chain().focus();
          if (e.state.selection.empty && !e.isActive("link"))
            chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
          else chain.extendMarkRange("link").setLink({ href }).run();
          e.commands.setTextSelection(e.state.selection.to);
          close();
        }}
      >
        <label>
          Link address
          <input
            data-focus
            placeholder="https://…"
            value={url}
            onChange={(ev) => {
              setUrl(ev.target.value);
              setCopied("");
            }}
          />
        </label>
        {href && !valid && <p role="alert">Use https://, http:// or mailto:</p>}
        <div className="flex flex-wrap gap-2">
          {valid && (
            <>
              <a className="action" href={href} target="_blank" rel="noopener noreferrer">
                Open
              </a>
              <button
                type="button"
                className="action"
                onClick={() =>
                  navigator.clipboard.writeText(href).then(
                    () => setCopied("Copied"),
                    () => setCopied("Copy unavailable"),
                  )
                }
              >
                {copied || "Copy"}
              </button>
            </>
          )}
          {e.isActive("link") && (
            <button
              type="button"
              className="action"
              onClick={() => {
                e.chain().focus().extendMarkRange("link").unsetLink().run();
                close();
              }}
            >
              Remove link
            </button>
          )}
          <button className="action primary ml-auto" disabled={!valid}>
            Save link
          </button>
        </div>
      </form>
    </Dialog>
  );
}
