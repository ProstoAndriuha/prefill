/* prefill.here interactions */
import { setupTour } from './app-tour.js';
import { setupCinema } from './app-cinema.js';
import { setupExplorer } from './app-explorer.js';

// theme
const themeButtons = [...document.querySelectorAll('[data-theme-toggle]')];
const syncTheme = () => {
  const dark = document.documentElement.classList.contains('dark');
  for (const b of themeButtons) b.setAttribute('aria-pressed', String(dark));
};
for (const b of themeButtons) {
  b.addEventListener('click', () => {
    const dark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem('prefill:theme', dark ? 'dark' : 'light'); } catch {}
    syncTheme();
  });
}
syncTheme();

const cinema = document.querySelector('.cinema');
const video = document.getElementById('tour-video');
const railItems = [...document.querySelectorAll('.rail [data-app]')];
const chapters = [...document.querySelectorAll('.chapter')];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
setupTour({ video, cinema, railItems, chapters, reduceMotion });
setupCinema({ cinema, video });
setupExplorer();
