import { useSuiteChrome } from "./useSuiteChrome";
import type { Me } from "../api";
import type { IconName } from "../icons";
import type { Item } from "./storage";
import { useSuiteNavigation } from "./useSuiteNavigation";
import { useSuiteSync } from "./useSuiteSync";
import { useSuiteLibrary } from "./useSuiteLibrary";
import { useSuiteSelection } from "./useSuiteSelection";
import { useSuiteEvents } from "./useSuiteEvents";
import { useSuiteFileActions } from "./useSuiteFileActions";
import { useSuiteState } from "./useSuiteState";
import { useSuitePersistence, message } from "./useSuitePersistence";
import { useSuiteUploads } from "./useSuiteUploads";

import { lazy, type InputHTMLAttributes } from "react";



import { bytes, download, isFile } from "./storage";

import "./suite.css";
import "./file-home.css";
import "./editors.css";
import "./drive-polish.css";

const Sheets = lazy(() => import("./Sheets"));
type Props = {
  me: Me;
  onOpenSecurity: (section?: string) => void;
  onLogout: () => void;
  onUsage: (bytes: number) => void;
};
const folderInputAttrs = { webkitdirectory: "", directory: "" } as InputHTMLAttributes<HTMLInputElement>;
const SMART_FOLDERS: [string, IconName][] = [
  ["Images", "image"],
  ["PDFs", "file"],
  ["Books", "file"],
  ["Large files", "disk"],
  ["Recently modified", "undo"],
  ["Duplicates", "copy"],
];

export function useSuiteController(props: Props) {
  const { me, onUsage, onOpenSecurity, onLogout } = props;
  const {
    currentAppId, app, labelFor, phone, privateMode, generation, refresh, reload,
    cursors, review, reviewing, names, initialWarm, items, list, refs,
    links, view, show, folder, enter, search, find, sort,
    order, sortDir, setSortDir, pickSort, sizeMB, setSizeMB, largeEnough, typeFilter,
    setTypeFilter, layout, setLayout, checked, setChecked, bulkMove, setBulkMove, status,
    say, error, fail, readings, setReadings, selected, pick, moreMenu,
    setMoreMenu, move, moving, active, open, picker, choose, source,
    filter, menu, toggle, newMenu, setNewMenu, newMenuRef, fileMenu, setFileMenu,
    fileMenuRef, settings, setSettings, sharing, setSharing, storageOpen, setStorageOpen, titleOpen,
    setTitleOpen, palette, setPalette, dupGroups, setDupGroups, dupBusy, setDupBusy, dupFailed,
    setDupFailed, dupRetry, setDupRetry, itemsRef, dragOverlay, setDragOverlay, dragDepthRef, draggingIdsRef,
    draggingIds, setDraggingIds, dropTargetId, setDropTargetId, expandedFolders, setExpandedFolders, folderInput, sheetsApi,
    registerSheets, dialog, ask, askConfirm, finishDialog, input, query, selectionAnchor,
    docsInsert, current, file, latest,
  } = useSuiteState();
  const { pending, saving, timer, key, replace, act, usage, edit, change, flush, save, saveMany } = useSuitePersistence({
    userId: me.user.id, generation, itemsRef, list, say, fail, onUsage, open, show, askConfirm,
  });
  const { create, home, attach } = useSuiteNavigation({ onUsage, app, show, folder, enter, find, order, setSortDir, setChecked, setBulkMove, say, fail, pick, moving, choose, filter, toggle, itemsRef, setExpandedFolders, ask, askConfirm, docsInsert, current, latest, pending, saving, replace, usage, edit, change, save });
  const { uploads, transferring, busy, uploadState, setUploadPct, report, checkUploads, cancelActiveUpload, receive } = useSuiteUploads({
    userId: me.user.id, app, folder, current, itemsRef, create, save, replace, attach, usage, say, fail, message,
  });
  const closeFile = () => {
    pick("");
    moving(false);
    setMoreMenu(false);
  };
  const { usedIn, trash, duplicateItem, deleteForeverBatch } = useSuiteFileActions({
    userId: me.user.id, items, refs, readings, generation, list, setChecked, selected, pick, closeFile,
    askConfirm, save, saveMany, replace, usage, report, say, fail,
  });
  const folderItem = items.find((i) => i.id === folder);
  const used = me.plan.storage_used_bytes;
  const limit = me.plan.storage_limit_bytes;


  useSuiteSync({ app, generation, refresh, reload, cursors, names, initialWarm, list, links, say, fail, setReadings, selected, pick, active, setPalette, pending, timer, act, usage, edit, flush, transferring, checkUploads });
  const { parents, folders, allTrashed, allDocs, allSheets, foldersByParent, toggleFolderExpand, extraCopies, dupIds, visible } = useSuiteLibrary({ app, items, view, folder, search, sort, sortDir, largeEnough, typeFilter, readings, source, dupGroups, setDupGroups, setDupBusy, setDupFailed, dupRetry, setExpandedFolders, usedIn });
  const {
    selectRow, account, trigger, changeSize, checkOne,
    checkedItems, checkedTrash, checkedFiles, fileBytes, allStarred,
    moveNodes, checkedIds, allVisibleChecked, toggleAll, bulkTrash,
    bulkRestore, bulkStar, bulkDownload, bulkMoveTo, startItemDrag,
    endItemDrag, folderDropProps,
  } = useSuiteSelection({
    currentAppId, app, items, view, sizeMB,
    setSizeMB, checked, setChecked, setBulkMove, say,
    fail, itemsRef, setDragOverlay, dragDepthRef, draggingIdsRef,
    draggingIds, setDraggingIds, dropTargetId, setDropTargetId, askConfirm,
    input, selectionAnchor, act, flush, saveMany,
    usedIn, visible,
  });
  async function downloadItem(target: Item) {
    if (isFile(target)) {
      await download(target.data.name, new Blob([(await bytes(target)) as BlobPart], { type: target.data.mime || "application/octet-stream" }));
      say("Downloaded " + target.data.name);
      return;
    }
    if (target.data.type === "docs") {
      const { markdown } = await import("./Docs");
      await download((target.data.name || "Untitled") + ".md", new Blob([markdown(target.data)], { type: "text/markdown;charset=utf-8" }));
      say("Downloaded " + target.data.name);
      return;
    }
    if (target.data.type === "sheets") {
      const book = await (await import("./workbook")).exportWorkbook(target.data);
      await download((target.data.name || "Untitled") + ".xlsx", new Blob([book.xlsx as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      say("Downloaded " + target.data.name);
    }
  }



  const { paletteCommands, paletteOpenItem, primaryLabel, showFileMenu, menuFor, newMenuOptions, openHomeItem, currentIsSheet, currentIsDoc, homeSearch, titleEl } = useSuiteChrome({
    setChecked, onOpenSecurity, app, current, setSettings, setNewMenu, toggle, folderInput, fileMenu, items, setFileMenu, phone, setTitleOpen, query, search, find, view, pick, act, edit, change, create, home, trigger,
  });
  useSuiteEvents({ app, view, checked, setChecked, bulkMove, pick, moreMenu, setMoreMenu, newMenu, fileMenu, setFileMenu, settings, sharing, storageOpen, palette, itemsRef, dialog, ask, selectionAnchor, current, file, act, save, deleteForeverBatch, home, visible, bulkTrash, paletteOpenItem });
  return {
    settings,
    me,
    onOpenSecurity,
    onLogout,
    currentAppId,
    app,
    labelFor,
    phone,
    privateMode,
    review,
    reviewing,
    names,
    items,
    view,
    folder,
    search,
    sort,
    order,
    sortDir,
    setSortDir,
    pickSort,
    sizeMB,
    largeEnough,
    typeFilter,
    setTypeFilter,
    layout,
    setLayout,
    checked,
    setChecked,
    bulkMove,
    setBulkMove,
    status,
    say,
    error,
    fail,
    pick,
    moreMenu,
    setMoreMenu,
    move,
    moving,
    open,
    picker,
    choose,
    source,
    filter,
    menu,
    toggle,
    newMenu,
    setNewMenu,
    newMenuRef,
    fileMenu,
    setFileMenu,
    fileMenuRef,
    setSettings,
    sharing,
    setSharing,
    storageOpen,
    setStorageOpen,
    titleOpen,
    setTitleOpen,
    palette,
    setPalette,
    dupGroups,
    dupBusy,
    dupFailed,
    setDupRetry,
    dragOverlay,
    setDragOverlay,
    dragDepthRef,
    draggingIdsRef,
    draggingIds,
    expandedFolders,
    folderInput,
    sheetsApi,
    registerSheets,
    dialog,
    ask,
    askConfirm,
    finishDialog,
    input,
    docsInsert,
    current,
    file,
    latest,
    pending,
    timer,
    key,
    replace,
    act,
    usage,
    edit,
    change,
    flush,
    save,
    uploads,
    transferring,
    busy,
    uploadState,
    setUploadPct,
    report,
    checkUploads,
    cancelActiveUpload,
    receive,
    closeFile,
    usedIn,
    trash,
    duplicateItem,
    deleteForeverBatch,
    folderItem,
    used,
    limit,
    create,
    home,
    attach,
    parents,
    folders,
    allTrashed,
    allDocs,
    allSheets,
    foldersByParent,
    toggleFolderExpand,
    extraCopies,
    dupIds,
    visible,
    selectRow,
    account,
    trigger,
    changeSize,
    checkOne,
    checkedItems,
    checkedTrash,
    checkedFiles,
    fileBytes,
    allStarred,
    moveNodes,
    checkedIds,
    allVisibleChecked,
    toggleAll,
    bulkTrash,
    bulkRestore,
    bulkStar,
    bulkDownload,
    bulkMoveTo,
    startItemDrag,
    endItemDrag,
    folderDropProps,
    downloadItem,
    paletteCommands,
    paletteOpenItem,
    primaryLabel,
    showFileMenu,
    menuFor,
    newMenuOptions,
    openHomeItem,
    currentIsSheet,
    currentIsDoc,
    homeSearch,
    titleEl,
    SMART_FOLDERS,
    folderInputAttrs,
    Sheets,
  };
}

export type SuiteModel = ReturnType<typeof useSuiteController>;
export type SuiteProps = Props;
