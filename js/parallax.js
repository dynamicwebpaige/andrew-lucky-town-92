const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
const clamp01 = (val) => clamp(val, 0, 1);

// Wipe geometry calibrated from layer alpha measurements.
export const WIPE_CONFIG = {
  w1: {
    visMinX: 0.323,
    visMaxX: 0.677,
    spineMinX: 0.335,
    spineMaxX: 0.665,
  },
  w2: {
    visMinY: 0.323,
    visMaxY: 0.681,
    spineMinY: 0.336,
    spineMaxY: 0.665,
  },
};

// Anchored edges from layer alpha measurements so
// inward travel never exposes a transparent seam along an anchored border,
// while outward travel off an anchored border runs freely.
export const LAYER_ANCHORS = {
  s1Mid: { bottom: true, left: false, right: false, top: false },
  s1Near: { bottom: true, left: false, right: true, top: false },
  s2Mid: { bottom: true, left: false, right: true, top: false },
  s2Near: { bottom: true, left: false, right: true, top: false },
  s3Mid: { bottom: true, left: false, right: false, top: false },
  s3Near: { bottom: true, left: true, right: true, top: false },
};

const OVERSCAN = 1.18;
const FREE_OUTWARD_PX = 320;

function clampAnchoredOffset(dx, dy, anchors, marginX, marginY) {
  const safeX = marginX * 0.9;
  const safeY = marginY * 0.9;

  const minX = anchors.right ? -safeX : -FREE_OUTWARD_PX;
  const maxX = anchors.left ? safeX : FREE_OUTWARD_PX;
  const minY = anchors.bottom ? -safeY : -FREE_OUTWARD_PX;
  const maxY = anchors.top ? safeY : FREE_OUTWARD_PX;

  return [clamp(dx, minX, maxX), clamp(dy, minY, maxY)];
}

function getQueryFlags() {
  const params = new URLSearchParams(window.location.search);
  const pRaw = params.get('p');
  let pParam = null;
  if (pRaw !== null && pRaw !== '') {
    const parsed = Number.parseFloat(pRaw);
    if (Number.isFinite(parsed)) {
      pParam = clamp01(parsed);
    }
  }
  const screenshot = params.get('screenshot') === '1';
  const reducedMotionParam = params.get('reducedMotion') === '1';
  return { pParam, screenshot, reducedMotionParam };
}

function isReducedMotionActive(reducedMotionParam) {
  if (reducedMotionParam) {
    return true;
  }
  return Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
}

function isCoarsePointer() {
  return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}

function waitForImage(img, timeoutMs = 4500) {
  if (!img) {
    return Promise.resolve();
  }
  if (img.complete && img.naturalWidth > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.removeEventListener('load', done);
      img.removeEventListener('error', done);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
}

function warmDecodeOffscreen(imgs) {
  for (const img of imgs) {
    if (!img) continue;
    const decodeOne = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
    };
    if (img.complete && img.naturalWidth > 0) {
      decodeOne();
    } else {
      img.addEventListener('load', decodeOne, { once: true });
    }
  }
}

export function initParallax({ onProgressChange } = {}) {
  const { pParam, screenshot, reducedMotionParam } = getQueryFlags();
  const reducedMotion = isReducedMotionActive(reducedMotionParam);

  if (screenshot) {
    document.documentElement.classList.add('is-screenshot');
  }
  if (reducedMotion) {
    document.documentElement.classList.add('reduced-motion');
  }

  const stageLoader = document.getElementById('stage-loader');
  const cornerHeader = document.getElementById('corner-header');
  const cinemaTrack = document.querySelector('.cinema-track');
  const stage = document.getElementById('parallax-stage');
  const listeningRoom = document.getElementById('concert-stage');

  const scene1El = document.getElementById('scene-1');
  const scene2El = document.getElementById('scene-2');
  const scene3El = document.getElementById('scene-3');
  const wipe1El = document.getElementById('wipe-1');
  const wipe2El = document.getElementById('wipe-2');

  const s1Scene = document.getElementById('s1-scene');
  const coverTitle = document.getElementById('cover-title');
  const s1Mid = document.getElementById('s1-mid');
  const s1Near = document.getElementById('s1-near');

  const s2Scene = document.getElementById('s2-scene');
  const s2Mid = document.getElementById('s2-mid');
  const s2Near = document.getElementById('s2-near');

  const s3Scene = document.getElementById('s3-scene');
  const s3Mid = document.getElementById('s3-mid');
  const s3Near = document.getElementById('s3-near');

  const w1Truss = document.getElementById('w1-truss');
  const w2Beam = document.getElementById('w2-beam');

  const sceneCopyCover = document.getElementById('scene-copy-cover');
  const sceneCopyS2 = document.getElementById('scene-copy-s2');
  const sceneCopyS3 = document.getElementById('scene-copy-s3');

  const s1Meta = document.getElementById('s1-meta');
  const s1Dedication = document.getElementById('s1-dedication');
  const btnPlayShow = document.getElementById('btn-play-show');
  const s2Headline = document.getElementById('s2-headline');
  const s2Body = document.getElementById('s2-body');
  const s3Headline = document.getElementById('s3-headline');
  const s3Body = document.getElementById('s3-body');
  const btnStartTrackOne = document.getElementById('btn-start-track-one');
  const cornerWordmark = document.getElementById('corner-wordmark');
  const btnCornerListen = document.getElementById('btn-corner-listen');
  const btnCornerNotes = document.getElementById('btn-corner-notes');

  let targetP = 0;
  let renderP = 0;
  let targetOverscroll = 0;
  let renderOverscroll = 0;
  let targetPointerX = 0;
  let targetPointerY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let rafId = 0;
  let lastNotifiedP = -1;

  function getTrackScrollDist() {
    if (!cinemaTrack) {
      return 1;
    }
    return Math.max(1, cinemaTrack.offsetHeight - window.innerHeight);
  }

  function applyLayerTransform(el, dx, dy, scale = 1, extra = '') {
    if (!el) return;
    const prefix = extra ? `${extra} ` : '';
    const scaleStr = scale !== 1 ? ` scale(${scale.toFixed(4)})` : '';
    el.style.transform = `${prefix}translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)${scaleStr}`;
  }

  function applyOpticalBlur(el, px) {
    if (!el) return;
    if (reducedMotion || px <= 0.1) {
      if (el.style.filter !== 'none') {
        el.style.filter = 'none';
      }
      return;
    }
    el.style.filter = `blur(${px.toFixed(2)}px)`;
  }

  function renderAtProgress(p, overscroll) {
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const baseW = Math.max(vw, vh * (16 / 9));
    const baseH = Math.max(vh, vw * (9 / 16));
    const frameW = baseW * OVERSCAN;
    const frameH = baseH * OVERSCAN;
    const marginX = Math.max(24, (frameW - vw) / 2);
    const marginY = Math.max(24, (frameH - vh) / 2);

    const px = reducedMotion || isCoarsePointer() ? 0 : pointerX;
    const py = reducedMotion || isCoarsePointer() ? 0 : pointerY;

    // Slide the fixed stage smoothly upward once scrollY passes trackScrollDist.
    if (stage) {
      stage.style.transform = `translate3d(0, ${(-overscroll).toFixed(2)}px, 0)`;
      stage.classList.toggle('is-past', overscroll >= vh);
    }

    if (cornerHeader) {
      cornerHeader.classList.toggle('is-visible', p >= 0.2);
    }

    // Scene 1: Cover (p: 0.00 -> 0.34)
    const s1Hidden = p >= 0.38;
    if (scene1El) {
      scene1El.style.visibility = s1Hidden ? 'hidden' : 'visible';
    }
    const t1 = clamp01(p / 0.34);
    if (!s1Hidden) {
      if (s1Scene) {
        const [dx, dy] = clampAnchoredOffset(
          -18 * px,
          -56 * t1 - 10 * py,
          { top: true, right: true, bottom: true, left: true },
          marginX,
          marginY,
        );
        applyLayerTransform(s1Scene, dx, dy, 1.03 + 0.12 * t1);
      }
      if (coverTitle) {
        const coverTitleFade = 1 - clamp01((p - 0.06) / 0.12);
        const titleScale = 1 - 0.06 * t1;
        coverTitle.style.opacity = coverTitleFade.toFixed(3);
        coverTitle.style.visibility = coverTitleFade <= 0.01 ? 'hidden' : 'visible';
        coverTitle.style.transform =
          `translate3d(calc(-50% + ${(8 * px).toFixed(2)}px), ${(-110 * t1 + 4 * py).toFixed(2)}px, 0) scale(${titleScale.toFixed(4)})`;
      }
      if (s1Mid) {
        const [dx, dy] = clampAnchoredOffset(
          48 * t1 + 36 * px,
          34 * t1 + 14 * py,
          LAYER_ANCHORS.s1Mid,
          marginX,
          marginY,
        );
        applyLayerTransform(s1Mid, dx, dy, 1 + 0.16 * t1);
      }
      if (s1Near) {
        const [dx, dy] = clampAnchoredOffset(
          190 * t1 + 64 * px,
          120 * t1 + 28 * py,
          LAYER_ANCHORS.s1Near,
          marginX,
          marginY,
        );
        applyLayerTransform(s1Near, dx, dy, 1 + 0.25 * t1);
        applyOpticalBlur(s1Near, t1 > 0.04 ? t1 * 4.2 : 0);
      }
      if (sceneCopyCover) {
        const coverFade = 1 - clamp01((p - 0.14) / 0.11);
        sceneCopyCover.style.opacity = coverFade.toFixed(3);
        sceneCopyCover.style.visibility = coverFade <= 0.01 ? 'hidden' : 'visible';
        sceneCopyCover.style.pointerEvents = coverFade < 0.2 ? 'none' : 'auto';
        sceneCopyCover.style.transform = `translate3d(0, ${(-24 * (1 - coverFade)).toFixed(2)}px, 0)`;
      }
    } else {
      applyOpticalBlur(s1Near, 0);
    }

    // Transition 1 -> 2 (p: 0.28 -> 0.38): w1-truss right-to-left wipe.
    const tw1 = clamp01((p - 0.28) / 0.10);
    if (tw1 <= 0) {
      if (wipe1El) wipe1El.style.visibility = 'hidden';
      if (scene2El) {
        scene2El.style.visibility = 'hidden';
        scene2El.style.clipPath = 'inset(0 0 0 100%)';
      }
    } else if (tw1 >= 1) {
      if (wipe1El) wipe1El.style.visibility = 'hidden';
      if (scene2El) {
        scene2El.style.visibility = p >= 0.74 ? 'hidden' : 'visible';
        scene2El.style.clipPath = 'inset(0 0 0 0%)';
      }
    } else {
      const w1H = Math.max(vh, vw * (9 / 16));
      const w1W = w1H * (16 / 9);
      const w1Y = (vh - w1H) / 2;
      const startTx = vw - WIPE_CONFIG.w1.visMinX * w1W + 6;
      const endTx = -WIPE_CONFIG.w1.visMaxX * w1W - 6;
      const tx = startTx + (endTx - startTx) * tw1;
      const spineMidX = ((WIPE_CONFIG.w1.spineMinX + WIPE_CONFIG.w1.spineMaxX) / 2) * w1W;
      const cutXScreen = tx + spineMidX;
      const cutPct = clamp((cutXScreen / vw) * 100, 0, 100);

      if (wipe1El) wipe1El.style.visibility = 'visible';
      if (w1Truss) {
        w1Truss.style.transform = `translate3d(${tx.toFixed(2)}px, ${w1Y.toFixed(2)}px, 0)`;
      }
      if (scene2El) {
        scene2El.style.visibility = 'visible';
        scene2El.style.clipPath = `inset(0 0 0 ${cutPct.toFixed(3)}%)`;
      }
    }

    // Scene 2: Snowstorm Birthday (p: 0.35 -> 0.68)
    const s2Hidden = p <= 0.28 || p >= 0.74;
    const t2 = clamp01((p - 0.35) / 0.33);
    if (!s2Hidden) {
      if (s2Scene) {
        const [dx, dy] = clampAnchoredOffset(
          -28 * t2 - 16 * px,
          -34 * t2 - 9 * py,
          { top: true, right: true, bottom: true, left: true },
          marginX,
          marginY,
        );
        applyLayerTransform(s2Scene, dx, dy, 1.02 + 0.12 * t2);
      }
      if (s2Mid) {
        const [dx, dy] = clampAnchoredOffset(
          105 * t2 + 32 * px,
          52 * t2 + 12 * py,
          LAYER_ANCHORS.s2Mid,
          marginX,
          marginY,
        );
        applyLayerTransform(s2Mid, dx, dy, 1 + 0.15 * t2);
      }
      if (s2Near) {
        const [dx, dy] = clampAnchoredOffset(
          220 * t2 + 58 * px,
          110 * t2 + 24 * py,
          LAYER_ANCHORS.s2Near,
          marginX,
          marginY,
        );
        applyLayerTransform(s2Near, dx, dy, 1 + 0.26 * t2);
        applyOpticalBlur(s2Near, 0.6 + t2 * 3.6);
      }
      if (sceneCopyS2) {
        const in2 = clamp01((p - 0.37) / 0.06);
        const out2 = clamp01((p - 0.56) / 0.07);
        const alpha2 = in2 * (1 - out2);
        const yOff2 = (1 - in2) * 22 - out2 * 22;
        sceneCopyS2.style.opacity = alpha2.toFixed(3);
        sceneCopyS2.style.visibility = alpha2 <= 0.01 ? 'hidden' : 'visible';
        sceneCopyS2.style.transform = `translate3d(0, ${yOff2.toFixed(2)}px, 0)`;
      }
    } else {
      applyOpticalBlur(s2Near, 0);
    }

    // Transition 2 -> 3 (p: 0.64 -> 0.74): w2-beam bottom-to-top wipe.
    const tw2 = clamp01((p - 0.64) / 0.10);
    if (tw2 <= 0) {
      if (wipe2El) wipe2El.style.visibility = 'hidden';
      if (scene3El) {
        scene3El.style.visibility = 'hidden';
        scene3El.style.clipPath = 'inset(100% 0 0 0)';
      }
    } else if (tw2 >= 1) {
      if (wipe2El) wipe2El.style.visibility = 'hidden';
      if (scene3El) {
        scene3El.style.visibility = 'visible';
        scene3El.style.clipPath = 'inset(0% 0 0 0)';
      }
    } else {
      const w2W = Math.max(vw, vh * (16 / 9));
      const w2H = w2W * (9 / 16);
      const w2X = (vw - w2W) / 2;
      const startTy = vh - WIPE_CONFIG.w2.visMinY * w2H + 6;
      const endTy = -WIPE_CONFIG.w2.visMaxY * w2H - 6;
      const ty = startTy + (endTy - startTy) * tw2;
      const spineMidY = ((WIPE_CONFIG.w2.spineMinY + WIPE_CONFIG.w2.spineMaxY) / 2) * w2H;
      const cutYScreen = ty + spineMidY;
      const cutPct = clamp((cutYScreen / vh) * 100, 0, 100);

      if (wipe2El) wipe2El.style.visibility = 'visible';
      if (w2Beam) {
        w2Beam.style.transform = `translate3d(${w2X.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`;
      }
      if (scene3El) {
        scene3El.style.visibility = 'visible';
        scene3El.style.clipPath = `inset(${cutPct.toFixed(3)}% 0 0 0)`;
      }
    }

    // Scene 3: Stage Floor & DAT (p: 0.70 -> 1.00)
    const s3Hidden = p <= 0.64;
    const t3 = clamp01((p - 0.70) / 0.30);
    if (!s3Hidden) {
      if (s3Scene) {
        const [dx, dy] = clampAnchoredOffset(
          -16 * px,
          -36 * t3 - 9 * py,
          { top: true, right: true, bottom: true, left: true },
          marginX,
          marginY,
        );
        applyLayerTransform(s3Scene, dx, dy, 1.02 + 0.12 * t3);
      }
      if (s3Mid) {
        const [dx, dy] = clampAnchoredOffset(
          76 * t3 + 34 * px,
          46 * t3 + 12 * py,
          LAYER_ANCHORS.s3Mid,
          marginX,
          marginY,
        );
        applyLayerTransform(s3Mid, dx, dy, 1 + 0.15 * t3);
      }
      if (s3Near) {
        const [dx, dy] = clampAnchoredOffset(
          56 * px,
          135 * t3 + 24 * py,
          LAYER_ANCHORS.s3Near,
          marginX,
          marginY,
        );
        applyLayerTransform(s3Near, dx, dy, 1 + 0.24 * t3);
        applyOpticalBlur(s3Near, t3 * 3.5);
      }
      if (sceneCopyS3) {
        const in3 = clamp01((p - 0.73) / 0.06);
        const yOff3 = (1 - in3) * 22;
        sceneCopyS3.style.opacity = in3.toFixed(3);
        sceneCopyS3.style.visibility = in3 <= 0.01 ? 'hidden' : 'visible';
        sceneCopyS3.style.pointerEvents = in3 < 0.2 ? 'none' : 'auto';
        sceneCopyS3.style.transform = `translate3d(0, ${yOff3.toFixed(2)}px, 0)`;
      }
    } else {
      applyOpticalBlur(s3Near, 0);
    }

    if (onProgressChange && Math.abs(p - lastNotifiedP) > 0.0005) {
      lastNotifiedP = p;
      onProgressChange(p);
    }
  }

  function scheduleLoop() {
    if (rafId) {
      return;
    }
    const tick = () => {
      rafId = 0;
      const dp = targetP - renderP;
      const dov = targetOverscroll - renderOverscroll;
      const dpx = targetPointerX - pointerX;
      const dpy = targetPointerY - pointerY;

      if (screenshot || reducedMotion) {
        renderP = targetP;
        renderOverscroll = targetOverscroll;
        pointerX = 0;
        pointerY = 0;
      } else {
        renderP = Math.abs(dp) < 0.0003 ? targetP : renderP + dp * 0.14;
        renderOverscroll = Math.abs(dov) < 0.4 ? targetOverscroll : renderOverscroll + dov * 0.18;
        pointerX = Math.abs(dpx) < 0.002 ? targetPointerX : pointerX + dpx * 0.14;
        pointerY = Math.abs(dpy) < 0.002 ? targetPointerY : pointerY + dpy * 0.14;
      }

      renderAtProgress(renderP, renderOverscroll);

      const needsMore =
        !screenshot &&
        !reducedMotion &&
        (Math.abs(targetP - renderP) >= 0.0003 ||
          Math.abs(targetOverscroll - renderOverscroll) >= 0.4 ||
          Math.abs(targetPointerX - pointerX) >= 0.002 ||
          Math.abs(targetPointerY - pointerY) >= 0.002);

      if (needsMore) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
  }

  function syncFromScroll({ immediate = false } = {}) {
    const dist = getTrackScrollDist();
    const scrollY = window.scrollY || window.pageYOffset || 0;
    targetP = clamp01(scrollY / dist);
    targetOverscroll = Math.max(0, scrollY - dist);

    if (immediate || screenshot || reducedMotion) {
      renderP = targetP;
      renderOverscroll = targetOverscroll;
      renderAtProgress(renderP, renderOverscroll);
      return;
    }
    scheduleLoop();
  }

  window.addEventListener(
    'scroll',
    () => {
      syncFromScroll();
    },
    { passive: true },
  );

  window.addEventListener('resize', () => {
    if (pParam !== null && screenshot) {
      window.scrollTo(0, Math.round(pParam * getTrackScrollDist()));
    }
    syncFromScroll({ immediate: true });
  });

  if (!reducedMotion && !isCoarsePointer()) {
    window.addEventListener(
      'pointermove',
      (event) => {
        const vw = window.innerWidth || 1;
        const vh = window.innerHeight || 1;
        targetPointerX = clamp((event.clientX / vw) * 2 - 1, -1, 1);
        targetPointerY = clamp((event.clientY / vh) * 2 - 1, -1, 1);
        if (screenshot) {
          pointerX = targetPointerX;
          pointerY = targetPointerY;
          renderAtProgress(renderP, renderOverscroll);
        } else {
          scheduleLoop();
        }
      },
      { passive: true },
    );
  }

  if (pParam !== null) {
    window.scrollTo(0, Math.round(pParam * getTrackScrollDist()));
  }
  syncFromScroll({ immediate: true });

  function buildQaTextBoxes() {
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const boxes = [];

    const pushEl = (el, label, allowBusyBg = false, parentCopyEl = null) => {
      if (!el) return;
      if (parentCopyEl) {
        const ps = window.getComputedStyle(parentCopyEl);
        if (ps.visibility === 'hidden' || Number.parseFloat(ps.opacity) < 0.5) {
          return;
        }
      }
      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || Number.parseFloat(style.opacity) < 0.5) {
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x0 = Math.max(0, Math.round(rect.left));
      const y0 = Math.max(0, Math.round(rect.top));
      const x1 = Math.min(vw, Math.round(rect.right));
      const y1 = Math.min(vh, Math.round(rect.bottom));
      if (x1 <= x0 || y1 <= y0) return;

      boxes.push({
        label,
        color: style.color,
        fontSize: Number.parseFloat(style.fontSize) || 16,
        fontWeight: Number.parseInt(style.fontWeight, 10) || 400,
        x0,
        y0,
        x1,
        y1,
        allowBusyBg,
      });
    };

    const overscroll = Math.max(0, (window.scrollY || 0) - getTrackScrollDist());
    const stageVisible = overscroll < vh * 0.9;

    if (stageVisible) {
      if (renderP >= 0.2) {
        pushEl(cornerWordmark, 'corner-wordmark', false);
        pushEl(btnCornerListen, 'corner-listen', false);
        pushEl(btnCornerNotes, 'corner-notes', false);
      }
      if (renderP < 0.28) {
        pushEl(coverTitle, 'cover-title', true);
        pushEl(s1Meta, 'cover-meta', false, sceneCopyCover);
        pushEl(s1Dedication, 'cover-dedication', false, sceneCopyCover);
        pushEl(btnPlayShow, 'cover-cta', false, sceneCopyCover);
      }
      if (renderP >= 0.37 && renderP <= 0.64) {
        pushEl(s2Headline, 's2-headline', false, sceneCopyS2);
        pushEl(s2Body, 's2-body', false, sceneCopyS2);
      }
      if (renderP >= 0.72) {
        pushEl(s3Headline, 's3-headline', false, sceneCopyS3);
        pushEl(s3Body, 's3-body', false, sceneCopyS3);
        pushEl(btnStartTrackOne, 's3-cta', false, sceneCopyS3);
      }
    }

    return boxes;
  }

  // Image loading & warm-decode choreography.
  const beat0Images = [s1Scene, s1Mid, s1Near];
  const offscreenImages = [w1Truss, s2Scene, s2Mid, s2Near, w2Beam, s3Scene, s3Mid, s3Near];

  const getVisibleImagesForP = (p) => {
    if (p < 0.28) return beat0Images;
    if (p < 0.38) return [...beat0Images, w1Truss, s2Scene, s2Mid, s2Near];
    if (p < 0.64) return [s2Scene, s2Mid, s2Near];
    if (p < 0.74) return [s2Scene, s2Mid, s2Near, w2Beam, s3Scene, s3Mid, s3Near];
    return [s3Scene, s3Mid, s3Near];
  };

  const waitTargets = screenshot ? getVisibleImagesForP(targetP) : beat0Images;

  const fontsReady = document.fonts && document.fonts.ready
    ? Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 2500)),
      ])
    : Promise.resolve();

  Promise.all([...waitTargets.map((img) => waitForImage(img)), fontsReady]).then(() => {
    if (pParam !== null) {
      window.scrollTo(0, Math.round(pParam * getTrackScrollDist()));
    }
    syncFromScroll({ immediate: true });

    if (stageLoader) {
      stageLoader.classList.add('is-hidden');
      if (screenshot) {
        stageLoader.style.display = 'none';
      }
    }

    warmDecodeOffscreen(offscreenImages);

    if (screenshot) {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          syncFromScroll({ immediate: true });
          window.__QA_TEXT_BOXES__ = buildQaTextBoxes();
          document.body.id = 'screenshot-ready';
        });
      });
    }
  });

  return {
    getProgress: () => renderP,
    scrollToTop: () => {
      window.scrollTo({
        top: 0,
        behavior: reducedMotion || screenshot ? 'auto' : 'smooth',
      });
    },
    scrollToListeningRoom: () => {
      const top = listeningRoom ? listeningRoom.offsetTop : getTrackScrollDist() + window.innerHeight;
      window.scrollTo({
        top,
        behavior: reducedMotion || screenshot ? 'auto' : 'smooth',
      });
    },
    hasExplicitProgressParam: () => pParam !== null,
  };
}
