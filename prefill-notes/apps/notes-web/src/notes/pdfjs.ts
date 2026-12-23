import {scopedAsset} from "../crypto/client";
import * as pdfjs from "pdfjs-dist";

pdfjs.GlobalWorkerOptions.workerSrc = scopedAsset(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString());

export { pdfjs };
