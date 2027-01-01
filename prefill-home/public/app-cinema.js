export function setupCinema({ cinema, video }) {
  // Keep direct MP4 links usable without JS. Only load the selected recording.
  if (cinema?.showModal) {
    const player = cinema.querySelector('video');
    const status = cinema.querySelector('[role=status]');
    const search = cinema.querySelector('input');
    const list = cinema.querySelector('.cinema__list');
    let request, objectURL, resumeTour, current;
    let index;
    const playDemo = () => player.play().catch(() => { /* Native controls remain available. */ });

    function syncChapter() {
      const next = Array.from(list.children).findLast(b => Number(b.dataset.start) <= player.currentTime + .03);
      if (current === next) return;
      current?.removeAttribute('aria-current');
      current = next;
      current?.setAttribute('aria-current', 'true');
      if (current && !search.value && !list.matches(':hover, :focus-within')) {
        current.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    }

    function showChapters(rows) {
      list.replaceChildren();
      for (const [start, title] of rows) {
        const button = document.createElement('button');
        const time = document.createElement('span');
        time.textContent = Math.floor(start / 60) + ':' + String(Math.floor(start % 60)).padStart(2, '0');
        button.dataset.start = start;
        button.append(time, title);
        button.onclick = () => {
          player.currentTime = start;
          playDemo();
        };
        list.append(button);
      }
      const empty = document.createElement('p');
      empty.textContent = 'No matching chapters.';
      empty.hidden = true;
      list.append(empty);
      search.disabled = false;
      syncChapter();
    }

    search.oninput = () => {
      const query = search.value.trim().toLowerCase();
      let count = 0;
      for (const b of list.querySelectorAll('button')) {
        b.hidden = !b.textContent.toLowerCase().includes(query);
        if (!b.hidden) count++;
      }
      list.querySelector('p').hidden = count > 0;
      list.scrollTop = 0;
    };
    player.ontimeupdate = syncChapter;
    player.onerror = () => { status.textContent = 'Video unavailable. Try opening the demo again.'; };
    cinema.querySelector('header button').onclick = () => cinema.close();
    cinema.addEventListener('click', e => {
      if (e.target !== cinema) return;
      const r = cinema.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) cinema.close();
    });
    cinema.onclose = () => {
      request.abort();
      player.pause();
      player.removeAttribute('src');
      player.load();
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = null;
      if (resumeTour) {
        const rect = video.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < innerHeight) video.play().catch(() => {});
      }
    };

    for (const link of document.querySelectorAll('[data-demo]')) {
      link.setAttribute('aria-haspopup', 'dialog');
      link.addEventListener('click', async e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        request = new AbortController();
        const { signal } = request;
        resumeTour = video && !video.paused;
        video?.pause();
        cinema.querySelector('h2').textContent = link.querySelector('strong').textContent + ' demo';
        player.poster = link.querySelector('img').src;
        status.textContent = 'Loading demo…';
        search.value = '';
        search.disabled = true;
        list.replaceChildren();
        cinema.showModal();

        // The static host can return a full file for Range requests. A blob makes
        // every chapter seekable without a second download on those hosts.
        index ??= fetch('/media/demos/chapters.json').then(r => r.json()).catch(() => null);
        try {
          const response = await fetch(link.href, { signal });
          if (!response.ok) throw new Error('Missing video');
          const blob = await response.blob();
          if (signal.aborted) return;
          objectURL = URL.createObjectURL(blob);
          player.src = objectURL;
          status.textContent = '';
          playDemo();
          const rows = (await index)?.[link.dataset.demo];
          if (signal.aborted) return;
          if (rows) showChapters(rows);
          else list.textContent = 'Chapter list unavailable.';
        } catch {
          if (!signal.aborted) status.textContent = 'Video unavailable. Try opening the demo again.';
        }
      });
    }
  }
}
