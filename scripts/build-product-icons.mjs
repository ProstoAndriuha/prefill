import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { PRODUCT_ART } from "../prefill-web/src/product-art.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const products = ["notes", "journal", "tasks", "drive", "docs", "sheets", "books", "code"];
const sizes = { "apple-touch-icon.png": 180, "icon-192.png": 192, "icon-512.png": 512, "icon-maskable-512.png": 512 };

for (const product of products) {
  const art = PRODUCT_ART[product];
  const directory = join(root, "prefill-web/product-icons", product);
  mkdirSync(directory, { recursive: true });
  const svg = (maskable = false) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64"${maskable ? "" : ' rx="14"'} fill="#20242C"/>
  <g transform="translate(12 12) scale(1.6666667)" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path stroke="#F7F6F2" d="${art.main}"/>
    <path stroke="${art.color}" d="${art.detail}"/>
  </g>
</svg>
`;
  const favicon = join(directory, "favicon.svg");
  writeFileSync(favicon, svg());
  // Render PNGs from the same source at the exact platform sizes.
  for (const [file, size] of Object.entries(sizes)) {
    const source = file.includes("maskable") ? svg(true) : svg();
    execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), "-o", join(directory, file)], { input: source });
  }
  // These three products also run independently from the shared web shell.
  if (["notes", "journal", "tasks"].includes(product)) {
    const publicDir = join(root, `prefill-${product}/apps/${product}-web/public`);
    for (const file of ["favicon.svg", ...Object.keys(sizes)]) copyFileSync(join(directory, file), join(publicDir, file));
    copyFileSync(favicon, join(root, `prefill-${product}/apps/landing-web/public/favicon.svg`));
  }
}
