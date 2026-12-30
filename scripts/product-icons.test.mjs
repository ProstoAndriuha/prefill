import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRODUCT_ART } from "../prefill-web/src/product-art.mjs";

const products = Object.keys(PRODUCT_ART).filter(id => id !== "home");
const asset = (id, file) => readFileSync(new URL(`../prefill-web/product-icons/${id}/${file}`, import.meta.url));

test("each product favicon uses its shared symbol and accent", () => {
  const symbols = new Set();
  const colors = new Set();
  for (const id of products) {
    const svg = asset(id, "favicon.svg").toString();
    const art = PRODUCT_ART[id];
    assert.ok(svg.includes(`d="${art.main}"`));
    assert.ok(svg.includes(`d="${art.detail}"`));
    assert.ok(svg.includes(art.color));
    symbols.add(art.main);
    colors.add(art.color.toUpperCase());
  }
  assert.equal(symbols.size, products.length);
  assert.equal(colors.size, products.length);
});

test("platform icons have the advertised PNG dimensions", () => {
  for (const id of products) {
    for (const [file, size] of Object.entries({
      "apple-touch-icon.png": 180, "icon-192.png": 192,
      "icon-512.png": 512, "icon-maskable-512.png": 512,
    })) {
      const png = asset(id, file);
      assert.equal(png.subarray(1, 4).toString(), "PNG");
      assert.equal(png.readUInt32BE(16), size);
      assert.equal(png.readUInt32BE(20), size);
    }
  }
});
