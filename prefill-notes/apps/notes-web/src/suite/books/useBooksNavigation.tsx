import { useEffect, useState } from "react";

import { type Item } from "../storage";

import { isSameView, viewKey, type BooksView } from "./model";

import { ShelfGlyph } from "./books-tools";
import type { BooksProps } from "./useBooksState";
import type { useBooksState } from "./useBooksState";
import type { useBooksLibrary } from "./useBooksLibrary";
import type { useBooksUpload } from "./useBooksUpload";
import type { useBooksAcquisition } from "./useBooksAcquisition";

export function useBooksNavigation(previous: BooksProps & ReturnType<typeof useBooksState> & ReturnType<typeof useBooksLibrary> & ReturnType<typeof useBooksUpload> & ReturnType<typeof useBooksAcquisition>) {
  const {
    setPanel,
    view,
    setView,
    search,
    pick,
    close,
    shelves,
  } = previous;
  function details(item: Item) {
    pick(item);
    setPanel("Book details");
  }
  const navButton = (target: BooksView, icon: Parameters<typeof ShelfGlyph>[0]["name"]) => (
    <button
      key={viewKey(target)}
      className="suite-nav-item"
      aria-current={isSameView(target, view) ? "page" : undefined}
      onClick={() => {
        setView(target);
        search("");
        close();
      }}
    >
      <ShelfGlyph name={icon} />
      {target.name}
    </button>
  );
  const nav = (
    <nav className="bk-nav" aria-label="Books">
      <div className="bk-nav-group">
        <p>Your library</p>
        {navButton({ kind: "builtin", name: "Library" }, "library")}
        {navButton({ kind: "builtin", name: "Reading" }, "reading")}
        {navButton({ kind: "builtin", name: "Finished" }, "finished")}
        {navButton({ kind: "builtin", name: "Notebook" }, "notebook")}
      </div>
      <div className="bk-nav-group">
        <p>Explore</p>
        {navButton({ kind: "builtin", name: "Discover" }, "discover")}
      </div>
      {!!shelves.length && (
        <div className="bk-nav-group">
          <p>Collections</p>
          {shelves.map((s) => navButton({ kind: "collection", name: s }, "collection"))}
        </div>
      )}
      <div className="bk-nav-group bk-nav-settings">
        <button className="suite-nav-item" onClick={() => setPanel("Settings")}>
          <ShelfGlyph name="settings" />
          Settings
        </button>
      </div>
    </nav>
  );
  const [online, connect] = useState(navigator.onLine);
  useEffect(() => {
    const change = () => connect(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);

  return {
    details,
    nav,
    online,
  };
}
