export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class ConcertPlayer {
  constructor({ tracks, getAudioUrl, onStateChange }) {
    this.tracks = tracks;
    this.getAudioUrl = getAudioUrl;
    this.onStateChange = onStateChange || (() => {});

    this.currentIndex = 0;
    this.quality = 'mp3';
    this.continuous = true;
    this.isPlaying = false;
    this.isLoading = false;
    this.isBuffering = false;
    this.isEnded = false;
    this.error = null;
    this.notice = null;
    this.currentTime = 0;
    this.duration = tracks[0]?.durationSec ?? 0;
    this.bufferedFraction = 0;
    this.volume = 1;
    this.muted = false;

    this.audio = new Audio();
    this.audio.preload = 'auto';

    this.preloader = new Audio();
    this.preloader.preload = 'metadata';

    this._preloadedForKey = null;
    this._pendingSeekCleanup = null;
    this._loadToken = 0;

    this._bindAudioEvents();
    this._bindMediaSession();
  }

  get currentTrack() {
    return this.tracks[this.currentIndex];
  }

  get nextTrack() {
    return this.currentIndex < this.tracks.length - 1
      ? this.tracks[this.currentIndex + 1]
      : null;
  }

  getState() {
    return {
      currentIndex: this.currentIndex,
      track: this.currentTrack,
      nextTrack: this.nextTrack,
      quality: this.quality,
      continuous: this.continuous,
      isPlaying: this.isPlaying,
      isLoading: this.isLoading,
      isBuffering: this.isBuffering,
      isEnded: this.isEnded,
      error: this.error,
      notice: this.notice,
      currentTime: this.currentTime,
      duration: this.duration,
      bufferedFraction: this.bufferedFraction,
      volume: this.volume,
      muted: this.muted,
    };
  }

  _emit() {
    this.onStateChange(this.getState());
  }

  _clearPendingSeek() {
    if (this._pendingSeekCleanup) {
      this._pendingSeekCleanup();
      this._pendingSeekCleanup = null;
    }
  }

  _bindAudioEvents() {
    this.audio.addEventListener('loadstart', () => {
      this.isLoading = true;
      this.isEnded = false;
      this._emit();
    });

    this.audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        this.duration = this.audio.duration;
      }
      this.isLoading = false;
      this._updateBuffered();
      this._emit();
    });

    this.audio.addEventListener('canplay', () => {
      this.isLoading = false;
      this.isBuffering = false;
      this._emit();
    });

    this.audio.addEventListener('waiting', () => {
      if (this.isPlaying || !this.audio.paused) {
        this.isBuffering = true;
        this._emit();
      }
    });

    this.audio.addEventListener('playing', () => {
      this.isPlaying = true;
      this.isLoading = false;
      this.isBuffering = false;
      this.isEnded = false;
      this.error = null;
      this.notice = null;
      this._updateMediaSessionPlaybackState('playing');
      this._emit();
    });

    this.audio.addEventListener('pause', () => {
      this.isPlaying = false;
      this.isBuffering = false;
      this._updateMediaSessionPlaybackState('paused');
      this._emit();
    });

    this.audio.addEventListener('timeupdate', () => {
      this.currentTime = this.audio.currentTime || 0;
      if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        this.duration = this.audio.duration;
      }
      this._maybeWarmPreloader();
      this._emit();
    });

    this.audio.addEventListener('progress', () => {
      this._updateBuffered();
      this._emit();
    });

    this.audio.addEventListener('volumechange', () => {
      this.volume = this.audio.volume;
      this.muted = this.audio.muted;
      this._emit();
    });

    this.audio.addEventListener('ended', () => {
      this.isPlaying = false;
      this.isBuffering = false;
      this.isEnded = true;
      if (this.continuous && this.currentIndex < this.tracks.length - 1) {
        this.selectTrack(this.currentIndex + 1, { autoplay: true });
      } else {
        this._updateMediaSessionPlaybackState('none');
        this._emit();
      }
    });

    this.audio.addEventListener('error', () => {
      if (!this.audio.getAttribute('src')) {
        return;
      }
      this.isPlaying = false;
      this.isLoading = false;
      this.isBuffering = false;
      this.error = 'Audio stream error. Click Retry or switch format.';
      this._updateMediaSessionPlaybackState('none');
      this._emit();
    });
  }

  _updateBuffered() {
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : this.duration;
    if (!dur || !this.audio.buffered || this.audio.buffered.length === 0) {
      this.bufferedFraction = 0;
      return;
    }
    try {
      const end = this.audio.buffered.end(this.audio.buffered.length - 1);
      this.bufferedFraction = Math.max(0, Math.min(1, end / dur));
    } catch {
      this.bufferedFraction = 0;
    }
  }

  _maybeWarmPreloader() {
    const next = this.nextTrack;
    if (!next) {
      return;
    }
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : this.duration;
    if (!dur) {
      return;
    }
    const remaining = dur - this.currentTime;
    const key = `${next.index}:${this.quality}`;
    if (remaining <= 25 && this._preloadedForKey !== key) {
      this._preloadedForKey = key;
      this.preloader.src = this.getAudioUrl(next, this.quality);
      this.preloader.load();
    }
  }

  _bindMediaSession() {
    if (!('mediaSession' in navigator)) {
      return;
    }
    const safeHandler = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported Media Session action handlers.
      }
    };

    safeHandler('play', () => {
      this.play();
    });
    safeHandler('pause', () => {
      this.pause();
    });
    safeHandler('previoustrack', () => {
      this.prev();
    });
    safeHandler('nexttrack', () => {
      this.next();
    });
    safeHandler('seekto', (details) => {
      if (details && typeof details.seekTime === 'number') {
        this.seekTo(details.seekTime);
      }
    });
  }

  _updateMediaSessionMetadata() {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return;
    }
    const track = this.currentTrack;
    if (!track) {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${track.number}. ${track.title}`,
        artist: 'Bruce Springsteen',
        album: 'Civic Arena, Pittsburgh, PA (12/16/1992)',
      });
    } catch {
      // Ignore MediaMetadata errors in restricted contexts.
    }
  }

  _updateMediaSessionPlaybackState(state) {
    if (!('mediaSession' in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.playbackState = state;
    } catch {
      // Ignore unsupported playbackState updates.
    }
  }

  selectTrack(index, { autoplay = false } = {}) {
    const clamped = Math.max(0, Math.min(this.tracks.length - 1, index));
    this._clearPendingSeek();
    this._loadToken += 1;

    this.currentIndex = clamped;
    const track = this.currentTrack;

    this.currentTime = 0;
    this.duration = track.durationSec || 0;
    this.bufferedFraction = 0;
    this.error = null;
    this.notice = null;
    this.isEnded = false;
    this.isBuffering = false;
    this.isLoading = true;
    this._preloadedForKey = null;

    this.audio.pause();
    this.audio.src = this.getAudioUrl(track, this.quality);
    this.audio.load();

    this._updateMediaSessionMetadata();
    this._emit();

    if (autoplay) {
      this.play();
    }
  }

  async play() {
    const token = this._loadToken;
    this.error = null;
    this.notice = null;

    if (!this.audio.getAttribute('src')) {
      this.audio.src = this.getAudioUrl(this.currentTrack, this.quality);
      this.audio.load();
    }

    try {
      await this.audio.play();
    } catch (err) {
      if (token !== this._loadToken) {
        return;
      }
      if (err && err.name === 'AbortError') {
        return;
      }
      if (err && err.name === 'NotAllowedError') {
        this.isPlaying = false;
        this.isLoading = false;
        this.notice = 'Press Play to start audio.';
        this._emit();
        return;
      }
      this.isPlaying = false;
      this.isLoading = false;
      this.error = 'Audio stream error. Click Retry or switch format.';
      this._emit();
    }
  }

  pause() {
    this.audio.pause();
  }

  togglePlay() {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  next() {
    if (this.currentIndex < this.tracks.length - 1) {
      this.selectTrack(this.currentIndex + 1, { autoplay: this.isPlaying });
    }
  }

  prev() {
    if (this.currentTime > 4) {
      this.seekTo(0);
      return;
    }
    if (this.currentIndex > 0) {
      this.selectTrack(this.currentIndex - 1, { autoplay: this.isPlaying });
    } else {
      this.seekTo(0);
    }
  }

  seekTo(seconds) {
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : null;
    if (!dur) {
      return;
    }
    const target = Math.max(0, Math.min(dur, seconds));
    this.audio.currentTime = target;
    this.currentTime = target;
    this._emit();
  }

  seekToFraction(fraction) {
    const clamped = Math.max(0, Math.min(1, fraction));
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : this.duration;
    if (!dur) {
      return;
    }
    this.seekTo(clamped * dur);
  }

  setVolume(value) {
    const clamped = Math.max(0, Math.min(1, value));
    this.audio.volume = clamped;
    if (clamped > 0 && this.audio.muted) {
      this.audio.muted = false;
    }
  }

  toggleMute() {
    this.audio.muted = !this.audio.muted;
  }

  setContinuous(enabled) {
    this.continuous = Boolean(enabled);
    this._emit();
  }

  _reloadAtTime(savedTime, shouldPlay) {
    this._clearPendingSeek();
    this._loadToken += 1;
    const token = this._loadToken;

    this.error = null;
    this.notice = null;
    this.isLoading = true;
    this.isBuffering = false;
    this.bufferedFraction = 0;

    this.audio.pause();
    this.audio.src = this.getAudioUrl(this.currentTrack, this.quality);

    const onLoaded = () => {
      cleanup();
      if (token !== this._loadToken) {
        return;
      }
      if (savedTime > 0 && Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        const clampedTime = Math.min(savedTime, Math.max(0, this.audio.duration - 0.25));
        this.audio.currentTime = clampedTime;
        this.currentTime = clampedTime;
      }
      if (shouldPlay) {
        this.play();
      } else {
        this._emit();
      }
    };

    const cleanup = () => {
      this.audio.removeEventListener('loadedmetadata', onLoaded);
    };

    this._pendingSeekCleanup = cleanup;
    this.audio.addEventListener('loadedmetadata', onLoaded, { once: true });
    this.audio.load();
    this._emit();
  }

  setQuality(quality) {
    if (quality !== 'mp3' && quality !== 'flac') {
      return;
    }
    if (quality === this.quality) {
      return;
    }
    const savedTime = this.audio.currentTime || this.currentTime || 0;
    const wasPlaying = this.isPlaying || (!this.audio.paused && !this.audio.ended);
    this.quality = quality;
    this._preloadedForKey = null;
    this._reloadAtTime(savedTime, wasPlaying);
  }

  retry() {
    const savedTime = this.currentTime || 0;
    this._reloadAtTime(savedTime, true);
  }
}
