export const products = ["notes", "drive", "docs", "sheets", "books", "journal", "tasks", "code"];

const notesPublicProducts = new Set(["drive", "docs", "sheets", "books", "code"]);

export function publicSource(product) {
  return notesPublicProducts.has(product) ? "notes" : product;
}
