export function setupTour({ video, cinema, railItems, chapters, reduceMotion }) {
  const HOME_RETURN = 57; // Closing card
  const TOUR_LENGTH = 60;

  if (video) {
    const clock = document.getElementById('tour-clock');
    const progress = document.getElementById('tour-progress');
    const toggle = document.getElementById('tour-toggle');
    const toggleLabel = document.getElementById('tour-toggle-label');
    const figure = video.closest('.tour__screen');
    let userPaused = reduceMotion;
    let inView = true;
    let active = '';
    let raf = 0;

    const mmss = (s) => {
      const n = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
      return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    };

    const chapterAt = (t) => {
      if (t >= HOME_RETURN) return 'home';
      let id = 'home';
      for (const b of chapters) {
        const start = Number(b.dataset.start) || 0;
        if (t + 0.03 >= start) id = b.dataset.chapter;
      }
      return id;
    };

    const setActive = (id) => {
      if (id === active) return;
      active = id;
      for (const b of chapters) {
        const on = b.dataset.chapter === id;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      for (const el of railItems) el.classList.toggle('is-live', el.dataset.app === id);
    };

    const sync = () => {
      const t = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      setActive(chapterAt(t));
      if (clock) clock.textContent = mmss(t);
      if (progress) progress.style.width = `${Math.min(100, Math.max(0, (t / TOUR_LENGTH) * 100))}%`;
    };

    const syncToggle = () => {
      const paused = video.paused;
      if (toggle) {
        toggle.classList.toggle('is-paused', paused);
        toggle.setAttribute('aria-label', paused ? 'Play demo' : 'Pause demo');
      }
      if (toggleLabel) toggleLabel.textContent = paused ? 'Play' : 'Pause';
    };

    const tick = () => {
      sync();
      if (!video.paused) raf = requestAnimationFrame(tick);
    };

    const play = () => {
      userPaused = false;
      video.play().catch(() => syncToggle());
    };

    // Cloudflare's static asset responses (and wrangler dev) return the whole MP4 without
    // Range support, so the browser cannot seek the streaming source. Fetch the file
    // once in the background; on a chapter jump, swap to a Blob URL (instantly seekable).
    const sourceEl = video.querySelector('source');
    const sourceUrl = sourceEl ? sourceEl.src : video.currentSrc;
    let videoBytes = null;
    let videoFetch = null;
    const prefetchVideo = () => {
      if (!videoFetch) {
        videoFetch = fetch(sourceUrl).then((r) => {
          if (!r.ok) throw new Error('video fetch failed');
          return r.arrayBuffer();
        }).then((buf) => {
          videoBytes = buf;
          return buf;
        });
        videoFetch.catch(() => { videoFetch = null; });
      }
      return videoFetch;
    };
    let blobVideoUrl = '';
    const canSeekTo = (t) => {
      try {
        return video.seekable.length > 0 && video.seekable.end(0) >= t - 0.05;
      } catch {
        return false;
      }
    };
    const seekTo = async (start, shouldPlay) => {
      const target = Math.max(0, start + 0.01);
      setActive(chapterAt(start + 0.01));
      if (clock) clock.textContent = mmss(target);
      if (progress) progress.style.width = `${Math.min(100, Math.max(0, (target / TOUR_LENGTH) * 100))}%`;
      if (canSeekTo(target)) {
        try { video.currentTime = target; } catch {}
        if (shouldPlay) play();
        else syncToggle();
        return;
      }
      try {
        const buf = videoBytes || (await prefetchVideo());
        if (!blobVideoUrl) blobVideoUrl = URL.createObjectURL(new Blob([buf], { type: 'video/mp4' }));
        if (video.src !== blobVideoUrl) {
          const settle = () => {
            try { video.currentTime = target; } catch {}
            if (shouldPlay) play();
            else { userPaused = true; video.pause(); syncToggle(); }
          };
          video.addEventListener('loadedmetadata', settle, { once: true });
          video.src = blobVideoUrl;
          video.load();
        } else {
          video.currentTime = target;
          if (shouldPlay) play();
        }
      } catch {
        if (shouldPlay) play();
      }
    };

    if (toggle) {
      toggle.addEventListener('click', () => {
        if (video.paused) {
          play();
        } else {
          userPaused = true;
          video.pause();
        }
      });
    }

    for (const b of chapters) {
      b.addEventListener('click', () => {
        const start = Number(b.dataset.start) || 0;
        if (reduceMotion) {
          userPaused = true;
          void seekTo(start, false);
        } else {
          userPaused = false;
          void seekTo(start, true);
        }
      });
    }

    video.addEventListener('play', () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
      syncToggle();
      // Warm the local copy shortly after playback starts so the first chapter jump is instant.
      if (!videoBytes && !videoFetch) setTimeout(() => prefetchVideo().catch(() => {}), 1300);
    });
    video.addEventListener('pause', () => {
      cancelAnimationFrame(raf);
      raf = 0;
      sync();
      syncToggle();
    });
    video.addEventListener('seeked', sync);
    video.addEventListener('timeupdate', sync);
    video.addEventListener('loadedmetadata', sync);
    video.addEventListener('ended', sync);

    if ('IntersectionObserver' in window && figure) {
      new IntersectionObserver((entries) => {
        for (const e of entries) {
          inView = e.isIntersecting;
          if (inView) {
            if (!userPaused && !reduceMotion && !cinema?.open) video.play().catch(() => syncToggle());
          } else if (!video.paused) {
            video.pause();
          }
        }
      }, { threshold: 0.25 }).observe(figure);
    }

    sync();
    syncToggle();
    if (!userPaused && !reduceMotion) play();
  }
}
