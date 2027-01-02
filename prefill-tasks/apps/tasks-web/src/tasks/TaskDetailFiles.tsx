import { DrivePicker, reference } from "../DrivePicker";
import { api } from "../api";
import { vault } from "../crypto/client";
import { Close } from "./pixels";
import { errorMessage } from "../api";
import { sizeLabel } from "./files";
import type { DetailModel } from "./useDetailController";
export function TaskDetailFiles({ c }: { c: DetailModel }) {
  const {
    onEdit,
    files,
    t,
    fileRef,
    uploading,
    fileError,
    setFileError,
    dragOver,
    setDragOver,
    filesNow,
    addFiles,
    openFile,
    removeFile,
  } = c;
  return (
<section
        aria-labelledby="files-h"
        className="px-4 pt-5 max-md:px-0"
        onDragOver={(e) => {
          if (!files || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!files) return;
          e.preventDefault();
          setDragOver(false);
          void addFiles(e.dataTransfer.files);
        }}
      >
        <h2 id="files-h" className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold max-md:px-4 max-md:font-mono max-md:font-normal max-md:text-muted">
          Files {t.files.length > 0 && <span className="font-mono font-normal text-muted">{t.files.length}</span>}
        </h2>
        <ul>
          {t.files.map((a) => (
            <li key={a.id} className="flex items-center gap-2.5 border-b border-row py-1 max-md:px-4">
              <button type="button" onClick={() => void openFile(a)} disabled={!files} className="flex h-8 min-w-0 flex-1 items-center gap-3 text-left text-[14px] max-md:h-11">
                <span className="min-w-0 flex-1 truncate underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">{a.name}</span>
                <span className="flex-none font-mono text-[12px] text-muted">{sizeLabel(a.size)}</span>
              </button>
              <a href={`/drive/#${a.id}`} target="_blank" rel="noopener" className="text-xs underline">Manage in Drive</a>
              <button type="button" aria-label={`Remove ${a.name}`} onClick={() => removeFile(a)} disabled={!files} className="grid size-7 place-items-center text-muted hover:text-ink">
                <Close size={8} />
              </button>
            </li>
          ))}
          {uploading.map((name, i) => (
            <li key={`${name}-${i}`} className="flex h-9 items-center gap-3 border-b border-row font-mono text-[12px] text-muted max-md:px-4">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span>Encrypting and uploading…</span>
            </li>
          ))}
        </ul>
        {files&&<DrivePicker pick={async f=>{
          const link=reference(f)!
          if(filesNow.current.some(x=>x.id===link.id))return
          try{
            if(link.source!=="tasks"){
              try{await api.putRecord(link.id,0,await vault.sealRecord(link.id,link.meta),"file")}
              catch(e){if(!(e instanceof Error&&e.message==="version_conflict"))throw e}
            }
            const {name,mime,size}=link.meta
            onEdit({files:[...filesNow.current,{id:link.id,name,mime,size,added:Date.now()}]})
          }catch(e){setFileError(errorMessage(e))}
        }}/>}
        {files ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className={`mt-1.5 flex h-14 w-full items-center justify-center gap-2 border border-dashed text-[13px] max-md:mx-4 max-md:w-[calc(100%-2rem)] ${dragOver ? "border-ink text-ink" : "border-hair text-muted hover:border-ink hover:text-ink"}`}
          >
            Drop files here, or press <span className="kbd">F</span>
          </button>
        ) : (
          <p className="mt-1.5 text-[13px] text-muted max-md:px-4">Files can be attached once you're signed in to a prefill account.</p>
        )}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            // Copied first: clearing the input below empties the live FileList before addFiles reads it.
            if (e.target.files) void addFiles([...e.target.files]);
            e.target.value = "";
          }}
        />
        {fileError && <p role="alert" className="mt-1.5 text-[13px] text-muted max-md:px-4">{fileError}</p>}
      </section>
  );
}
