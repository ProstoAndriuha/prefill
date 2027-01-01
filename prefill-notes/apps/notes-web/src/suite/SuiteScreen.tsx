import { extractDroppedFiles } from "./dropped-files";
import { Suspense } from "react";
import { Docs } from "./Docs";
import { ImageThumb, kindOf } from "./bits";
import { SuiteHeader } from "./SuiteHeader";
import { SuiteNotices } from "./SuiteNotices";
import { SuiteWorkspace } from "./SuiteWorkspace";
import { SuiteDialogsView } from "./SuiteDialogsView";
import type { SuiteModel } from "./useSuiteController";

export function SuiteScreen({ model }: { model: SuiteModel }) {
  const {
    app,
    items,
    view,
    pick,
    setDragOverlay,
    dragDepthRef,
    draggingIdsRef,
    registerSheets,
    docsInsert,
    current,
    latest,
    pending,
    act,
    change,
    receive,
    Sheets,
  } = model;
  return (
<main
      className="suite suite--rail"
      data-product={view === "Home" && !current ? "home" : app}
      data-screen={current ? "editor" : view === "Home" ? "dashboard" : "library"}
      data-editing={current?.data.type === "docs" || current?.data.type === "sheets" ? current.data.type : undefined}
      onDragEnter={(e) => {
        if (draggingIdsRef.current.length || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepthRef.current++;
        setDragOverlay(true);
      }}
      onDragOver={(e) => {
        if (draggingIdsRef.current.length || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (draggingIdsRef.current.length || !e.dataTransfer.types.includes("Files")) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOverlay(false);
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        setDragOverlay(false);
        if (draggingIdsRef.current.length) return;
        if (!e.dataTransfer.types.includes("Files") && !e.dataTransfer.files.length) return;
        e.preventDefault();
        const dt = e.dataTransfer;
        act(async () => {
          const extracted = await extractDroppedFiles(dt);
          if (extracted.length) await receive(extracted.map((x) => x.file), extracted);
        });
      }}
    >
      <SuiteHeader model={model} />
      <SuiteNotices model={model} />
      {current ? (
        <>
          {current.data.type !== "docs" && !!current.data.links?.length && (
            <div className="attachments">
              {current.data.links.map((id) => {
                const i = items.find((v) => v.id === id);
                return (
                  <div key={id}>
                    {i && !i.data.driveTrash ? (
                      <>
                        <button onClick={() => pick(id)}>{i.data.name}</button>
                        {kindOf(i) === "image" && <ImageThumb item={i} />}
                      </>
                    ) : (
                      "Attachment unavailable"
                    )}
                    <button title="Remove attachment" onClick={() => change(current, { ...current.data, links: current.data.links?.filter((k) => k !== id) })}>
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {current.data.type === "docs" ? (
            <Docs key={current.id} data={current.data} change={(d) => change(current, d)} items={items} onOpenAttachment={(id) => pick(id)} insertRef={docsInsert} />
          ) : (
            <Suspense fallback={<p className="p-4">Opening spreadsheet…</p>}>
              <Sheets
                key={current.id}
                data={current.data}
                register={registerSheets}
                change={(ironcalc) => {
                  const item = pending.current ?? latest.current;
                  if (item?.id === current.id) change(item, { ...item.data, tabs: undefined, ironcalc });
                }}
              />
            </Suspense>
          )}
        </>
      ) : (
        <SuiteWorkspace model={model} />
      )}
      <SuiteDialogsView model={model} />
    </main>
  );
}
