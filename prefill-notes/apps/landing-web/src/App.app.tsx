import { useEffect } from "react";
import { Header } from "./App.header";
import { Hero } from "./App.hero";
import { Tour, Screens } from "./App.tour";
import { YouVsServer, PartOfPrefill } from "./App.privacy";
import { Pricing, Hosting } from "./App.pricing";
import { Faq, Join, Footer } from "./App.footer";

export function App() {
  useReveal();
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
      >
        Skip to content
      </a>
      <Header />
      <main id="main">
        <Hero />
        <Tour />
        <Screens />
        <YouVsServer />
        <PartOfPrefill />
        <Pricing />
        <Hosting />
        <Faq />
        <Join />
      </main>
      <Footer />
    </>
  );
}

/* ── helpers ─────────────────────────────────────────────────────── */

function useReveal() {
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -8% 0px" },
    );
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}
