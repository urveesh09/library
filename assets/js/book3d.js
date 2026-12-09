// Books as objects: the 3D book used on the shelf grid, the book page and the librarian's
// preview; the spines on the display shelf; and the motion that goes with them (tilt toward
// the pointer, drag to turn, shelf parallax). Everything degrades to a flat cover.

import {
  bookColor, callNumber, coverMarkup, escapeHtml, hashText, spineColorFromPixels,
} from "./shared.js";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = () => matchMedia("(hover: hover) and (pointer: fine)").matches;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Long titles get smaller type, so more of them fits on a spine.
function spineScale(title) {
  const n = [...title].length;
  return n <= 12 ? 1 : n <= 18 ? 0.88 : n <= 26 ? 0.78 : 0.7;
}

function spineText(book) {
  const label = callNumber(book);
  return `<span class="spine__title" style="--fs:${spineScale(book.title)}">${escapeHtml(book.title)}</span>` +
    (label ? `<span class="spine__label" aria-hidden="true">${escapeHtml(label)}</span>` : "");
}

/* ---------- markup ---------- */

// A hardback facing you: cover, spine, page edges and (optionally) a back cover.
// Thickness is a share of the cover's width and stays the same for the same book.
export function bookObject(book, { src = book.image, alt = "", eager = false, back = null } = {}) {
  const thickness = 10 + (hashText(book.id || book.title) % 7);
  const autoColor = src && !book.color ? " data-photo-color" : "";
  return `<div class="b3d" style="--t:${thickness};--cloth:${bookColor(book)}"${autoColor}>` +
    `<div class="b3d__face b3d__front">${coverMarkup(book, { src, alt, eager })}<span class="b3d__glare"></span></div>` +
    `<div class="b3d__face b3d__spine spine" aria-hidden="true">${spineText(book)}</div>` +
    `<div class="b3d__face b3d__fore"></div>` +
    `<div class="b3d__face b3d__head"></div>` +
    `<div class="b3d__face b3d__tail"></div>` +
    (back !== null ? `<div class="b3d__face b3d__back" aria-hidden="true">${back}</div>` : "") +
    (book.onLoan ? `<span class="b3d__slip" aria-hidden="true">On loan</span>` : "") +
    `</div>`;
}

// The back cover on a book's page: the opening of the description, the library's stamp and a
// barcode drawn from the book's id.
export function backCover(book, libraryName) {
  const words = book.description.split(/\s+/);
  const blurb = words.length > 34 ? `${words.slice(0, 34).join(" ")}…` : book.description;
  let h = hashText(book.id);
  const bars = Array.from({ length: 26 }, () => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    return 1 + (h % 3);
  });
  let x = 0;
  const rects = bars.map((w, i) => {
    const rect = i % 2 === 0 ? `<rect x="${x}" width="${w}" height="20"/>` : "";
    x += w;
    return rect;
  }).join("");
  return `<div class="bc">` +
    `<p class="bc__blurb">${escapeHtml(blurb)}</p>` +
    `<div class="bc__foot">` +
    `<p class="bc__stamp"><span>Ex libris</span>${escapeHtml(libraryName)}</p>` +
    `<svg class="bc__code" viewBox="0 0 ${x} 20" preserveAspectRatio="none">${rects}</svg>` +
    `</div></div>`;
}

// A book standing on the display shelf with its spine toward you.
export function shelfSpine(book, index) {
  const h = hashText(book.id || book.title);
  const width = (4.3 + ((h >>> 5) % 23) / 10).toFixed(2); // thickness, in shelf units
  const height = (0.84 + ((h >>> 11) % 17) / 100).toFixed(2); // share of the tallest book
  const by = book.author ? `, by ${book.author}` : "";
  return `<li class="sb" style="--w:${width};--hv:${height};--cloth:${bookColor(book)};--i:${index}" data-id="${escapeHtml(book.id)}">` +
    `<a class="sb__link" href="#/book/${encodeURIComponent(book.id)}">` +
    `<span class="sr-only">${escapeHtml(book.title + by)}</span>` +
    `<div class="sb__box" aria-hidden="true"${book.image && !book.color ? " data-photo-color" : ""}>` +
    `<div class="sb__face sb__spine spine">${spineText(book)}</div>` +
    `<div class="sb__face sb__cover">${coverMarkup(book)}</div>` +
    `<div class="sb__face sb__back"></div>` +
    `<div class="sb__face sb__head"></div>` +
    `</div></a></li>`;
}

// Two or three books lying flat at the end of the shelf.
export function shelfStack(books, index) {
  const items = books.map((book, i) => {
    const h = hashText(book.id || book.title);
    const width = (4.2 + ((h >>> 5) % 16) / 10).toFixed(2);
    const length = (0.9 + ((h >>> 11) % 11) / 100 - i * 0.03).toFixed(2);
    const by = book.author ? `, by ${book.author}` : "";
    return `<a class="sl" href="#/book/${encodeURIComponent(book.id)}" data-id="${escapeHtml(book.id)}" ` +
      `style="--w:${width};--lv:${length};--cloth:${bookColor(book)}">` +
      `<span class="sr-only">${escapeHtml(book.title + by)}</span>` +
      `<div class="sl__box" aria-hidden="true">` +
      `<div class="sl__face sl__spine spine">${spineText(book)}</div>` +
      `<div class="sl__face sl__top"></div>` +
      `<div class="sl__face sl__end"></div>` +
      `<div class="sl__face sl__end sl__end--left"></div>` +
      `</div></a>`;
  }).reverse().join("");
  return `<li class="stack" style="--i:${index}">${items}</li>`;
}

// The newest book, standing face out at the end of the shelf.
export function shelfFeature(book, index) {
  const by = book.author ? `, by ${book.author}` : "";
  return `<li class="feature" style="--i:${index}" data-id="${escapeHtml(book.id)}">` +
    `<a class="feature__link" href="#/book/${encodeURIComponent(book.id)}">` +
    `<span class="sr-only">${escapeHtml(`${book.title}${by}, the newest book`)}</span>` +
    `<div class="feature__stage" aria-hidden="true">${bookObject(book, { eager: true })}</div>` +
    `</a></li>`;
}

/* ---------- photo colours ---------- */

const colorCache = new Map();

// For photos saved before colours were recorded: read the spine colour off the photo itself.
export function watchPhotoColors(root = document) {
  root.addEventListener("load", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const box = img.closest("[data-photo-color]");
    if (!box) return;
    let color = colorCache.get(img.currentSrc);
    if (color === undefined) {
      color = null;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 12;
        canvas.height = 18;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 12, 18);
        color = spineColorFromPixels(ctx.getImageData(0, 0, 12, 18).data);
      } catch { /* a photo from another site can't be read; keep the cloth colour */ }
      colorCache.set(img.currentSrc, color);
    }
    if (color) box.style.setProperty("--cloth", color);
  }, true);
}

/* ---------- tilt toward the pointer (shelf grid) ---------- */

export function attachTilt(root, { item = ".book", stage = ".book__stage", max = 16 } = {}) {
  if (!finePointer()) return;
  let active = null;
  let last = null;
  let frame = 0;

  const leave = () => {
    if (!active) return;
    active.el.classList.remove("is-tilting");
    for (const name of ["--rx", "--ry", "--gx", "--gy"]) active.target.style.removeProperty(name);
    active = null;
  };

  const apply = () => {
    frame = 0;
    if (!active || !last) return;
    active.rect ||= active.stageEl.getBoundingClientRect();
    const { rect } = active;
    const x = clamp((last.clientX - rect.left) / rect.width, 0, 1);
    const y = clamp((last.clientY - rect.top) / rect.height, 0, 1);
    const style = active.target.style;
    style.setProperty("--ry", `${((x - 0.5) * 2 * max).toFixed(2)}deg`);
    style.setProperty("--rx", `${((0.5 - y) * 1.4 * max).toFixed(2)}deg`);
    style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
    style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
  };

  root.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    const el = event.target.closest(item);
    if (el !== active?.el) {
      leave();
      const stageEl = el?.querySelector(stage);
      if (stageEl) {
        active = { el, stageEl, target: el, rect: null };
        el.classList.add("is-tilting");
      }
    }
    last = event;
    if (active && !frame) frame = requestAnimationFrame(apply);
  });
  root.addEventListener("pointerleave", leave);
  window.addEventListener("scroll", () => { if (active) active.rect = null; }, { passive: true });
}

/* ---------- drag to turn (a book's page) ---------- */

export function attachSpin(stage, target, { onFace } = {}) {
  let angle = 0;
  let velocity = 0;
  let goal = 0;
  let drag = null;
  let frame = 0;
  let lastTime = 0;
  let face = "front";

  const render = () => target.style.setProperty("--spin", `${angle.toFixed(2)}deg`);
  const reportFace = () => {
    const next = Math.round(goal / 180) % 2 === 0 ? "front" : "back";
    if (next !== face) {
      face = next;
      onFace?.(face);
    }
  };

  const step = (time) => {
    const dt = Math.min(0.032, (time - lastTime) / 1000 || 0.016);
    lastTime = time;
    // A spring that settles with a small overshoot, like a book set down on a turntable.
    const force = 150 * (goal - angle) - 17 * velocity;
    velocity += force * dt;
    angle += velocity * dt;
    if (Math.abs(goal - angle) < 0.05 && Math.abs(velocity) < 0.5) {
      angle = goal % 360;
      goal = angle;
      velocity = 0;
      frame = 0;
      render();
      return;
    }
    render();
    frame = requestAnimationFrame(step);
  };

  const settle = () => {
    cancelAnimationFrame(frame);
    if (reducedMotion()) {
      angle = goal % 360;
      goal = angle;
      velocity = 0;
      render();
      return;
    }
    lastTime = performance.now();
    frame = requestAnimationFrame(step);
  };

  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    cancelAnimationFrame(frame);
    drag = { x: event.clientX, start: angle, lastX: event.clientX, lastT: event.timeStamp };
    velocity = 0;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add("is-dragging");
  });
  stage.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const degrees = (event.clientX - drag.x) * 0.55;
    angle = drag.start + degrees;
    const dt = event.timeStamp - drag.lastT;
    if (dt > 0) velocity = 0.7 * velocity + 0.3 * (((event.clientX - drag.lastX) * 0.55) / dt) * 1000;
    drag.lastX = event.clientX;
    drag.lastT = event.timeStamp;
    render();
  });
  const release = () => {
    if (!drag) return;
    drag = null;
    stage.classList.remove("is-dragging");
    goal = Math.round((angle + clamp(velocity, -900, 900) * 0.16) / 180) * 180;
    reportFace();
    settle();
  };
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);
  stage.addEventListener("lostpointercapture", release);

  return {
    turnOver() {
      goal = (Math.round(angle / 180) + 1) * 180;
      reportFace();
      settle();
    },
  };
}

/* ---------- the display shelf: pointer and tilt parallax ---------- */

export function attachParallax(niche, scene) {
  if (reducedMotion()) return () => {};
  let x = 0, y = 0, tx = 0, ty = 0;
  let frame = 0;
  let visible = true;
  let base = null;

  const step = () => {
    frame = 0;
    x += (tx - x) * 0.07;
    y += (ty - y) * 0.07;
    scene.style.setProperty("--px", x.toFixed(4));
    scene.style.setProperty("--py", y.toFixed(4));
    if (Math.abs(tx - x) > 0.0008 || Math.abs(ty - y) > 0.0008) frame = requestAnimationFrame(step);
  };
  const kick = () => { if (!frame && visible) frame = requestAnimationFrame(step); };

  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
  observer.observe(niche);

  const onPointer = (event) => {
    if (event.pointerType !== "mouse") return;
    tx = clamp((event.clientX / innerWidth) * 2 - 1, -1, 1);
    ty = clamp((event.clientY / innerHeight) * 2 - 1, -1, 1);
    kick();
  };
  const onLeave = () => { tx = 0; ty = 0; kick(); };

  // Phones that report tilt without asking (Android): the shelf follows how the phone is held.
  const onTilt = (event) => {
    if (event.beta == null || event.gamma == null) return;
    base ||= { beta: event.beta, gamma: event.gamma };
    base.beta += (event.beta - base.beta) * 0.01;
    base.gamma += (event.gamma - base.gamma) * 0.01;
    tx = clamp((event.gamma - base.gamma) / 18, -1, 1);
    ty = clamp((event.beta - base.beta) / 18, -1, 1);
    kick();
  };

  window.addEventListener("pointermove", onPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  const askTilt = typeof DeviceOrientationEvent !== "undefined" &&
    typeof DeviceOrientationEvent.requestPermission !== "function" && !finePointer();
  if (askTilt) window.addEventListener("deviceorientation", onTilt, { passive: true });

  return () => {
    observer.disconnect();
    window.removeEventListener("pointermove", onPointer);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    window.removeEventListener("deviceorientation", onTilt);
    cancelAnimationFrame(frame);
  };
}
