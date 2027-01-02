export function setupExplorer() {
  // app explorer
  const explorer = document.querySelector('[data-explorer]');
  if (explorer) {
    const tabs = [...explorer.querySelectorAll('[data-app-tab]')];
    const panels = [...explorer.querySelectorAll('[data-app-panel]')];
    const select = (id, focus = false) => {
      for (const tab of tabs) {
        const on = tab.dataset.appTab === id;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        if (on && focus) tab.focus();
      }
      for (const panel of panels) {
        const on = panel.dataset.appPanel === id;
        panel.hidden = !on;
        panel.classList.remove('is-entering');
        if (on) {
          // restart the pixel-step entrance
          void panel.offsetWidth;
          panel.classList.add('is-entering');
        }
      }
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => select(tab.dataset.appTab));
      tab.addEventListener('keydown', (e) => {
        let next = -1;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % tabs.length;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next < 0) return;
        e.preventDefault();
        select(tabs[next].dataset.appTab, true);
      });
    });
    for (const panel of panels) {
      panel.addEventListener('animationend', () => panel.classList.remove('is-entering'));
    }
  }
}
