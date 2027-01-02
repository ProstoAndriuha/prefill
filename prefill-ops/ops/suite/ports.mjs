// Local preview ports can be shifted together for an isolated rehearsal.
const web = Number(process.env.PREFILL_PREVIEW_PORT || 19405);
if (!Number.isInteger(web) || web < 1024 || web > 65534) throw Error("Invalid local preview port");
export const previewPort = web;
export const apiPort = web - 5;
export const bucketPort = web + 1;
export const previewOrigin = "http://127.0.0.1:" + web;
