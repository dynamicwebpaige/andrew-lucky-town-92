import { SHOW_META, TRACKS, getAudioUrl } from './tracks.js?v=3';
import { fetchLyrics, prefetchLyrics } from './lyrics.js?v=3';
import { ConcertPlayer, formatTime } from './player.js?v=3';
import { initParallax } from './parallax.js?v=3';

const FONT_MIN = 16;
const FONT_MAX = 24;
const FONT_DEFAULT = 19;
const FONT_STORAGE_KEY = 'pgh92_lyrics_font_size';

function parseTrackHash(hash) {
  const match = /^#track=(\d{1,2})$/i.exec((hash || '').trim());
  if (!match) {
    return null;
  }
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num < 1 || num > TRACKS.length) {
    return null;
  }
  return num - 1;
}

function formatSetName(setLabel) {
  if (setLabel === 'Set I') return 'Set One';
  if (setLabel === 'Set II') return 'Set Two';
  return setLabel;
}

function formatSubNote(badge) {
  if (!badge) return '';
  if (badge === 'Solo · Tour Final') return 'Solo, tour final';
  if (badge === 'Tour Final') return 'Tour final';
  if (badge === 'w/ Joe Grushecky') return 'With Joe Grushecky';
  return badge.replace(/\s*·\s*/g, ', ');
}

function getPreferredReducedMotion() {
  if (document.documentElement.classList.contains('reduced-motion')) {
    return true;
  }
  return Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
}

function loadSavedFontSize() {
  try {
    const raw = window.localStorage.getItem(FONT_STORAGE_KEY);
    if (!raw) {
      return FONT_DEFAULT;
    }
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= FONT_MIN && parsed <= FONT_MAX) {
      return parsed;
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
  return FONT_DEFAULT;
}

function saveFontSize(size) {
  try {
    window.localStorage.setItem(FONT_STORAGE_KEY, String(size));
  } catch {
    // Ignore storage errors.
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const deckEl = document.getElementById('transport-deck');
  const deckTrackTitle = document.getElementById('deck-track-title');
  const deckStatus = document.getElementById('deck-status');

  const btnPrev = document.getElementById('btn-prev');
  const btnPlay = document.getElementById('btn-play');
  const btnNext = document.getElementById('btn-next');
  const btnRetryAudio = document.getElementById('btn-retry-audio');

  const timeCurrent = document.getElementById('time-current');
  const timeDuration = document.getElementById('time-duration');
  const seekBar = document.getElementById('seek-bar');
  const seekBuffered = document.getElementById('seek-buffered');
  const seekPlayed = document.getElementById('seek-played');

  const btnMute = document.getElementById('btn-mute');
  const volumeBar = document.getElementById('volume-bar');
  const btnAutoNext = document.getElementById('btn-autonext');
  const qualityButtons = Array.from(document.querySelectorAll('.quality-btn'));

  const setlistGroupsEl = document.getElementById('setlist-groups');
  const colophonRuntime = document.getElementById('colophon-runtime');
  const colophonArchiveLink = document.getElementById('colophon-archive-link');

  const tabSetlist = document.getElementById('tab-setlist');
  const tabLyrics = document.getElementById('tab-lyrics');
  const setlistPane = document.getElementById('setlist-pane');
  const lyricsPane = document.getElementById('lyrics-pane');

  const lyricsTitle = document.getElementById('lyrics-title');
  const lyricsAlbum = document.getElementById('lyrics-album');
  const lyricsScroll = document.getElementById('lyrics-scroll');
  const stageNoteBox = document.getElementById('stage-note');
  const stageNoteText = document.getElementById('stage-note-text');
  const lyricsBody = document.getElementById('lyrics-body');

  const btnFontDown = document.getElementById('btn-font-down');
  const btnFontUp = document.getElementById('btn-font-up');
  const btnCopyLink = document.getElementById('btn-copy-link');

  const cornerWordmark = document.getElementById('corner-wordmark');
  const btnCornerListen = document.getElementById('btn-corner-listen');
  const btnCornerNotes = document.getElementById('btn-corner-notes');
  const btnPlayShow = document.getElementById('btn-play-show');
  const btnStartTrackOne = document.getElementById('btn-start-track-one');

  const linerModal = document.getElementById('liner-modal');
  const btnCloseModal = document.getElementById('btn-close-modal');
  const modalMetaGrid = document.getElementById('modal-meta-grid');
  const modalBandList = document.getElementById('modal-band-list');
  const modalGuestNote = document.getElementById('modal-guest-note');
  const modalArchiveLinks = document.getElementById('modal-archive-links');

  const trackRowButtons = new Map();
  let lastTrackIndex = -1;
  let lyricsRequestSeq = 0;
  let isSeeking = false;
  let copyTimer = null;
  let fontSize = loadSavedFontSize();
  let currentProgress = 0;
  let isAudioPlaying = false;

  function syncTransportVisibility() {
    if (!deckEl) return;
    const show = currentProgress >= 0.88 || isAudioPlaying;
    deckEl.classList.toggle('is-visible', show);
  }

  const parallax = initParallax({
    onProgressChange: (p) => {
      currentProgress = p;
      syncTransportVisibility();
    },
  });
  currentProgress = parallax.getProgress();
  syncTransportVisibility();

  function applyFontSize(size) {
    fontSize = Math.max(FONT_MIN, Math.min(FONT_MAX, size));
    document.documentElement.style.setProperty('--lyrics-size', `${fontSize}px`);
    btnFontDown.disabled = fontSize <= FONT_MIN;
    btnFontUp.disabled = fontSize >= FONT_MAX;
    saveFontSize(fontSize);
  }

  function syncDeckHeight() {
    if (!deckEl) {
      return;
    }
    const height = Math.ceil(deckEl.getBoundingClientRect().height);
    if (height > 0) {
      document.documentElement.style.setProperty('--deck-height', `${height}px`);
    }
  }

  function renderSetlist() {
    const groups = [];
    const bySet = new Map();
    for (const track of TRACKS) {
      if (!bySet.has(track.set)) {
        const list = [];
        bySet.set(track.set, list);
        groups.push({ set: track.set, tracks: list });
      }
      bySet.get(track.set).push(track);
    }

    const fragment = document.createDocumentFragment();
    for (const group of groups) {
      const section = document.createElement('section');
      section.className = 'set-group';

      const heading = document.createElement('h3');
      heading.className = 'set-group-title';
      heading.textContent = formatSetName(group.set);
      section.appendChild(heading);

      const listEl = document.createElement('div');
      listEl.className = 'set-track-list';

      for (const track of group.tracks) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'track-row';
        btn.dataset.index = String(track.index);

        const mainEl = document.createElement('span');
        mainEl.className = 'track-main';

        const titleEl = document.createElement('span');
        titleEl.className = 'track-title';
        titleEl.textContent = track.title;
        mainEl.appendChild(titleEl);

        const subNote = formatSubNote(track.badge);
        if (subNote) {
          const subEl = document.createElement('span');
          subEl.className = 'track-subnote';
          subEl.textContent = subNote;
          mainEl.appendChild(subEl);
        }

        const rightEl = document.createElement('span');
        rightEl.className = 'track-right';

        const barsEl = document.createElement('span');
        barsEl.className = 'playing-bars';
        barsEl.setAttribute('aria-hidden', 'true');
        barsEl.appendChild(document.createElement('span'));
        barsEl.appendChild(document.createElement('span'));
        barsEl.appendChild(document.createElement('span'));

        const durEl = document.createElement('span');
        durEl.className = 'track-duration';
        durEl.textContent = track.durationLabel;

        rightEl.appendChild(barsEl);
        rightEl.appendChild(durEl);

        btn.appendChild(mainEl);
        btn.appendChild(rightEl);

        btn.addEventListener('click', () => {
          player.selectTrack(track.index, { autoplay: true });
        });

        trackRowButtons.set(track.index, btn);
        listEl.appendChild(btn);
      }

      section.appendChild(listEl);
      fragment.appendChild(section);
    }

    setlistGroupsEl.replaceChildren(fragment);
  }

  function populateShowMeta() {
    colophonRuntime.textContent = SHOW_META.totalRuntimeLabel;
    colophonArchiveLink.href = SHOW_META.archiveUrl;

    const metaRows = [
      ['Concert Date', SHOW_META.date],
      ['Original Date', SHOW_META.originalDate],
      ['Venue', SHOW_META.venue],
      ['Attendance', SHOW_META.attendance],
      ['Promoter', SHOW_META.promoter],
      ['Ticket Price', SHOW_META.ticketPrice],
      ['Runtime', `${SHOW_META.totalRuntimeLabel} (${TRACKS.length} tracks)`],
      ['Archive ID', SHOW_META.archiveIdentifier],
    ];

    const metaFrag = document.createDocumentFragment();
    for (const [label, value] of metaRows) {
      const wrap = document.createElement('div');
      wrap.className = 'meta-item';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      metaFrag.appendChild(wrap);
    }
    modalMetaGrid.replaceChildren(metaFrag);

    const bandFrag = document.createDocumentFragment();
    for (const member of SHOW_META.bandMembers) {
      const li = document.createElement('li');
      li.textContent = member;
      bandFrag.appendChild(li);
    }
    modalBandList.replaceChildren(bandFrag);

    modalGuestNote.textContent = SHOW_META.guests && SHOW_META.guests.length > 0
      ? `Special guest: ${SHOW_META.guests.join('; ')}`
      : '';

    const links = [
      ['Internet Archive (FLAC / MP3)', SHOW_META.archiveUrl],
      ['Brucebase', SHOW_META.brucebaseUrl],
      ['Databruce', SHOW_META.databruceUrl],
    ];

    const linksFrag = document.createDocumentFragment();
    for (const [label, url] of links) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = label;
      linksFrag.appendChild(a);
    }
    modalArchiveLinks.replaceChildren(linksFrag);
  }

  function renderLyricsSkeleton() {
    const wrap = document.createElement('div');
    wrap.className = 'lyrics-skeleton';
    wrap.setAttribute('aria-label', 'Loading lyrics');

    const widths = ['w-80', 'w-65', 'w-90', 'w-55', 'gap', 'w-90', 'w-80', 'w-65', 'w-55'];
    for (const kind of widths) {
      const el = document.createElement('div');
      el.className = kind === 'gap' ? 'skeleton-gap' : `skeleton-line ${kind}`;
      wrap.appendChild(el);
    }
    lyricsBody.replaceChildren(wrap);
  }

  function renderLyricsError(track, message, fallbackUrl) {
    const box = document.createElement('div');
    box.className = 'lyrics-error';

    const p = document.createElement('p');
    p.textContent = message || 'Could not load lyrics from LRCLIB.';
    box.appendChild(p);

    const actions = document.createElement('div');
    actions.className = 'lyrics-error-actions';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'baseline-btn';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', () => {
      loadTrackLyrics(track);
    });
    actions.appendChild(retryBtn);

    const link = document.createElement('a');
    link.href = fallbackUrl || track.lyricsFallbackUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Search lyrics on SpringsteenLyrics.com';
    actions.appendChild(link);

    box.appendChild(actions);
    lyricsBody.replaceChildren(box);
  }

  function renderLyricsStanzas(track, stanzas, fallbackUrl) {
    if (!Array.isArray(stanzas) || stanzas.length === 0) {
      renderLyricsError(track, 'Reference lyrics were empty for this track.', fallbackUrl);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const stanza of stanzas) {
      const p = document.createElement('p');
      p.className = 'stanza';
      stanza.forEach((line, idx) => {
        if (idx > 0) {
          p.appendChild(document.createElement('br'));
        }
        p.appendChild(document.createTextNode(line));
      });
      frag.appendChild(p);
    }
    lyricsBody.replaceChildren(frag);
  }

  async function loadTrackLyrics(track) {
    const reqId = ++lyricsRequestSeq;
    renderLyricsSkeleton();

    const result = await fetchLyrics(track);
    if (reqId !== lyricsRequestSeq) {
      return;
    }

    if (result && result.status === 'ok') {
      renderLyricsStanzas(track, result.stanzas, track.lyricsFallbackUrl);
    } else {
      renderLyricsError(
        track,
        result?.message || 'Could not load lyrics from LRCLIB.',
        result?.fallbackUrl || track.lyricsFallbackUrl,
      );
    }
  }

  function updateLyricsHeader(track) {
    lyricsTitle.textContent = track.title;
    lyricsAlbum.textContent = track.guest
      ? `${track.album}, with ${track.guest}`
      : track.album;

    if (track.stageNote) {
      stageNoteText.textContent = track.stageNote;
      stageNoteBox.hidden = false;
    } else {
      stageNoteBox.hidden = true;
      stageNoteText.textContent = '';
    }
  }

  function updateTrackUrl(track) {
    const nextHash = `#track=${track.number}`;
    if (window.location.hash !== nextHash) {
      history.replaceState(null, '', nextHash);
    }
  }

  function setMobileView(view) {
    const showSetlist = view === 'setlist';
    tabSetlist.classList.toggle('is-active', showSetlist);
    tabSetlist.setAttribute('aria-selected', String(showSetlist));
    tabLyrics.classList.toggle('is-active', !showSetlist);
    tabLyrics.setAttribute('aria-selected', String(!showSetlist));

    setlistPane.classList.toggle('is-hidden-mobile', !showSetlist);
    lyricsPane.classList.toggle('is-hidden-mobile', showSetlist);
  }

  function updateDeckStatus(state) {
    deckStatus.classList.toggle('is-error', Boolean(state.error));
    btnRetryAudio.hidden = !state.error;

    if (state.error) {
      deckStatus.textContent = state.error;
      return;
    }
    if (state.notice) {
      deckStatus.textContent = state.notice;
      return;
    }
    if (state.isPlaying && state.isBuffering) {
      deckStatus.textContent = `Buffering ${state.quality.toUpperCase()} stream...`;
      return;
    }
    if (state.isLoading && state.isPlaying) {
      deckStatus.textContent = `Loading ${state.quality.toUpperCase()} audio...`;
      return;
    }
    if (state.isEnded && !state.nextTrack) {
      deckStatus.textContent = 'Show complete';
      return;
    }
    if (state.nextTrack) {
      deckStatus.textContent = `Up next: ${state.nextTrack.title}`;
      return;
    }
    deckStatus.textContent = 'Final track';
  }

  function handlePlayerState(state) {
    const track = state.track;
    const trackChanged = state.currentIndex !== lastTrackIndex;

    isAudioPlaying = state.isPlaying;
    document.body.classList.toggle('is-audio-playing', state.isPlaying);
    deckEl.classList.toggle('is-playing', state.isPlaying);
    syncTransportVisibility();

    deckTrackTitle.textContent = track.title;

    btnPlay.setAttribute('aria-label', state.isPlaying ? 'Pause' : 'Play');
    btnPrev.disabled = state.currentIndex === 0 && state.currentTime <= 4;
    btnNext.disabled = state.currentIndex >= TRACKS.length - 1;

    const dur = state.duration || track.durationSec || 0;
    if (!isSeeking) {
      const ratio = dur > 0 ? Math.max(0, Math.min(1, state.currentTime / dur)) : 0;
      seekBar.value = String(Math.round(ratio * 1000));
      seekPlayed.style.width = `${(ratio * 100).toFixed(2)}%`;
      timeCurrent.textContent = formatTime(state.currentTime);
    }
    seekBuffered.style.width = `${(state.bufferedFraction * 100).toFixed(2)}%`;
    timeDuration.textContent = formatTime(dur);

    const isMuted = state.muted || state.volume === 0;
    btnMute.classList.toggle('is-muted', isMuted);
    btnMute.setAttribute('aria-pressed', String(state.muted));
    btnMute.setAttribute('aria-label', isMuted ? 'Unmute' : 'Mute');
    volumeBar.value = String(state.muted ? 0 : state.volume);

    btnAutoNext.classList.toggle('is-active', state.continuous);
    btnAutoNext.setAttribute('aria-pressed', String(state.continuous));

    for (const qBtn of qualityButtons) {
      const active = qBtn.dataset.quality === state.quality;
      qBtn.classList.toggle('is-active', active);
      qBtn.setAttribute('aria-pressed', String(active));
    }

    updateDeckStatus(state);

    if (trackChanged) {
      const isInitialSelection = lastTrackIndex === -1;
      if (lastTrackIndex >= 0) {
        const prevBtn = trackRowButtons.get(lastTrackIndex);
        if (prevBtn) {
          prevBtn.removeAttribute('aria-current');
        }
      }
      lastTrackIndex = state.currentIndex;

      const activeBtn = trackRowButtons.get(state.currentIndex);
      if (activeBtn) {
        activeBtn.setAttribute('aria-current', 'true');
        if (!isInitialSelection) {
          activeBtn.scrollIntoView({
            block: 'nearest',
            behavior: getPreferredReducedMotion() ? 'auto' : 'smooth',
          });
        }
      }

      updateLyricsHeader(track);
      lyricsScroll.scrollTop = 0;
      loadTrackLyrics(track);

      if (state.nextTrack) {
        prefetchLyrics(state.nextTrack);
      }

      if (!isInitialSelection || parseTrackHash(window.location.hash) !== null) {
        updateTrackUrl(track);
      }
    }
  }

  renderSetlist();
  populateShowMeta();
  applyFontSize(fontSize);
  setMobileView('setlist');
  syncDeckHeight();

  if ('ResizeObserver' in window && deckEl) {
    const observer = new ResizeObserver(syncDeckHeight);
    observer.observe(deckEl);
  }
  window.addEventListener('resize', syncDeckHeight);

  const player = new ConcertPlayer({
    tracks: TRACKS,
    getAudioUrl,
    onStateChange: handlePlayerState,
  });

  const hashedInitial = parseTrackHash(window.location.hash);
  const initialIndex = hashedInitial ?? 0;
  player.selectTrack(initialIndex, { autoplay: false });

  if (hashedInitial !== null && !parallax.hasExplicitProgressParam()) {
    window.requestAnimationFrame(() => {
      parallax.scrollToListeningRoom();
    });
  }

  window.addEventListener('hashchange', () => {
    const hashedIndex = parseTrackHash(window.location.hash);
    if (hashedIndex !== null && hashedIndex !== player.currentIndex) {
      player.selectTrack(hashedIndex, { autoplay: player.isPlaying });
      if (!parallax.hasExplicitProgressParam()) {
        parallax.scrollToListeningRoom();
      }
    }
  });

  if (cornerWordmark) {
    cornerWordmark.addEventListener('click', () => {
      parallax.scrollToTop();
    });
  }

  if (btnCornerListen) {
    btnCornerListen.addEventListener('click', () => {
      parallax.scrollToListeningRoom();
    });
  }

  if (btnPlayShow) {
    btnPlayShow.addEventListener('click', () => {
      player.selectTrack(0, { autoplay: true });
      parallax.scrollToListeningRoom();
    });
  }

  if (btnStartTrackOne) {
    btnStartTrackOne.addEventListener('click', () => {
      player.selectTrack(0, { autoplay: true });
      parallax.scrollToListeningRoom();
    });
  }

  btnPlay.addEventListener('click', () => player.togglePlay());
  btnPrev.addEventListener('click', () => player.prev());
  btnNext.addEventListener('click', () => player.next());
  btnRetryAudio.addEventListener('click', () => player.retry());

  seekBar.addEventListener('pointerdown', () => {
    isSeeking = true;
  });

  seekBar.addEventListener('input', () => {
    isSeeking = true;
    const ratio = Number(seekBar.value) / 1000;
    const dur = player.duration || player.currentTrack?.durationSec || 0;
    seekPlayed.style.width = `${(ratio * 100).toFixed(2)}%`;
    timeCurrent.textContent = formatTime(ratio * dur);
  });

  seekBar.addEventListener('change', () => {
    const ratio = Number(seekBar.value) / 1000;
    isSeeking = false;
    player.seekToFraction(ratio);
  });

  window.addEventListener('pointerup', () => {
    if (isSeeking) {
      isSeeking = false;
    }
  });

  volumeBar.addEventListener('input', () => {
    player.setVolume(Number(volumeBar.value));
  });

  btnMute.addEventListener('click', () => player.toggleMute());
  btnAutoNext.addEventListener('click', () => player.setContinuous(!player.continuous));

  for (const qBtn of qualityButtons) {
    qBtn.addEventListener('click', () => {
      const q = qBtn.dataset.quality;
      if (q === 'mp3' || q === 'flac') {
        player.setQuality(q);
      }
    });
  }

  tabSetlist.addEventListener('click', () => setMobileView('setlist'));
  tabLyrics.addEventListener('click', () => setMobileView('lyrics'));

  btnFontDown.addEventListener('click', () => applyFontSize(fontSize - 1));
  btnFontUp.addEventListener('click', () => applyFontSize(fontSize + 1));

  btnCopyLink.addEventListener('click', async () => {
    const track = player.currentTrack;
    const url = new URL(window.location.href);
    url.hash = `track=${track.number}`;
    const text = url.toString();

    let copied = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
      document.body.removeChild(ta);
    }

    if (copyTimer) {
      window.clearTimeout(copyTimer);
    }
    btnCopyLink.textContent = copied ? 'Copied' : 'Failed';
    copyTimer = window.setTimeout(() => {
      btnCopyLink.textContent = 'Link';
    }, 1800);
  });

  function openModal() {
    if (typeof linerModal.showModal === 'function') {
      linerModal.showModal();
    } else {
      linerModal.setAttribute('open', '');
    }
  }

  function closeModal() {
    if (typeof linerModal.close === 'function') {
      linerModal.close();
    } else {
      linerModal.removeAttribute('open');
      if (btnCornerNotes) {
        btnCornerNotes.focus();
      }
    }
  }

  if (btnCornerNotes) {
    btnCornerNotes.addEventListener('click', openModal);
  }
  btnCloseModal.addEventListener('click', closeModal);

  linerModal.addEventListener('click', (event) => {
    if (event.target === linerModal) {
      closeModal();
    }
  });

  linerModal.addEventListener('close', () => {
    if (btnCornerNotes) {
      btnCornerNotes.focus();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (linerModal.open) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
      }
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const active = document.activeElement;
    const tag = active ? active.tagName.toLowerCase() : '';
    const isTypingField =
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      (active && active.isContentEditable);

    if (isTypingField) {
      return;
    }

    if (event.key === ' ') {
      if (tag === 'button' || tag === 'a') {
        return;
      }
      event.preventDefault();
      player.togglePlay();
      return;
    }

    if (event.key === 'j' || event.key === 'J' || (event.shiftKey && event.key === 'ArrowRight')) {
      event.preventDefault();
      player.next();
      return;
    }

    if (event.key === 'k' || event.key === 'K' || (event.shiftKey && event.key === 'ArrowLeft')) {
      event.preventDefault();
      player.prev();
      return;
    }

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      player.toggleMute();
    }
  });
});
