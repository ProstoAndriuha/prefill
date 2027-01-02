import { useInsertionEffect } from "react";

// Keep the base layout in the product module. Prefetching another product
// must not install its global reset or remove the current product's styles.
export function useProductStyles(css: string) {
  useInsertionEffect(() => {
    const style = document.createElement("style");
    style.setAttribute("data-product-base", "");
    style.textContent = css;
    // Feature stylesheets loaded by lazy screens should win at equal specificity.
    document.head.prepend(style);
    return () => style.remove();
  }, [css]);
}
