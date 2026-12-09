// The public shelf: a display shelf of the newest books, the full list with search, and a page
// for each book with its "Borrow on WhatsApp" link. Book pages live at #/book/<id> so they can
// be shared.

import config from "../../config.js";
import {
  BOOKS_PATH, callNumber, escapeHtml, formatDate, libraryName, matchesSearch, paragraphs,
  parseBooks, searchIndex, searchTerms, watchCoverErrors, whatsappUrl,
} from "./shared.js";
import {
  attachParallax, attachSpin, attachTilt, backCover, bookObject, reducedMotion, shelfFeature,
  shelfSpine, shelfStack, watchPhotoColors,
} from "./book3d.js";

const NAME = libraryName(config);
const BORROWING_OPEN = Boolean(whatsappUrl(config.whatsappNumber, "x"));
// Safari's engine, which every iPhone browser uses, crashes the tab in these page transitions
// when the page is full of 3D books, so there pages change without one.
const TRANSITIONS = typeof document.startViewTransition === "function" && navigator.vendor !== "Apple Computer, Inc.";
const $ = (selector) => document.querySelector(selector);
const els = {
  catalog: $("#catalog"),
  detail: $("#detail"),
  shelf: $("#shelf"),
  shelfTitle: $("#shelf-title"),
  notice: $("#notice"),
  matchNote: $("#match-note"),
  count: $("#count"),
  search: $("#search"),
  sort: $("#sort"),
  onlyAvailable: $("#only-available"),
  toolbar: $("#books"),
  introSub: $("#intro-sub"),
  status: $("#borrow-status"),
  surprise: $('[data-action="surprise"]'),
  howClosed: $("#how-closed"),
  niche: $("#niche"),
  scene: $("#niche-scene"),
  nicheRow: $("#niche-row"),
  caption: $("#niche-caption"),
};

const state = {
  status: "loading", // loading | ready | error
  books: [],
  query: "",
  sort: "newest",
  onlyAvailable: false,
  openId: null,
  lastOpenedId: null,
  catalogScroll: 0,
  cameFromCatalog: false,
  booted: false,
  shelfShown: false,
  from: null, // the element a book was opened from, for the page transition
  spin: null,
  stopFloat: null,
};

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const titleKey = (title) => title.replace(/^(the|a|an)\s+/i, "");
const surname = (author) => author.replace(/\(.*?\)/g, "").trim().split(/\s+/).pop() || "";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const byNewest = (a, b) => (b.addedAt || "").localeCompare(a.addedAt || "");
const pointerHint = matchMedia("(hover: hover) and (pointer: fine)").matches
  ? "Point at a spine to take the book out"
  : "Tap a spine to open the book";

/* ---------- setup ---------- */

function applyLibraryDetails() {
  document.title = NAME;
  document.querySelectorAll("[data-library-name]").forEach((el) => { el.textContent = NAME; });
  const general = whatsappUrl(config.whatsappNumber, `Hi! I have a question about ${NAME}.`);
  if (general) {
    document.querySelectorAll("[data-wa-general]").forEach((a) => { a.href = general; a.hidden = false; });
    document.querySelectorAll("[data-wa-general-wrap]").forEach((el) => { el.hidden = false; });
  }
  els.status.innerHTML = BORROWING_OPEN
    ? `<span class="dot dot--open" aria-hidden="true"></span>Borrowing is open`
    : `<span class="dot dot--soon" aria-hidden="true"></span>Borrowing opens soon`;
  els.howClosed.hidden = BORROWING_OPEN;
}

async function load() {
  state.status = "loading";
  renderShelf();
  try {
    const response = await fetch(BOOKS_PATH, { cache: "no-cache" });
    if (response.status === 404) {
      state.books = [];
    } else if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    } else {
      state.books = parseBooks(await response.json());
    }
    state.books.forEach((book) => { book.index = searchIndex(book.title, book.author, book.description); });
    state.status = "ready";
  } catch (error) {
    console.error("Could not load the books", error);
    state.status = "error";
  }
  renderIntro();
  renderNiche();
  renderShelf();
  route({ force: true, instant: true });
}

/* ---------- the display shelf ---------- */

function availableNewest() {
  return state.books.filter((book) => !book.onLoan).sort(byNewest);
}

function renderNiche() {
  if (state.status !== "ready") return;
  const books = availableNewest().slice(0, 18);
  const [feature, ...rest] = books;
  const stack = rest.length >= 7 ? rest.slice(0, 2) : [];
  const spines = rest.slice(stack.length);

  let i = 0;
  const parts = [];
  if (stack.length) parts.push(shelfStack(stack, i++));
  spines.forEach((book) => parts.push(shelfSpine(book, i++)));
  if (feature) parts.push(shelfFeature(feature, i++));
  els.nicheRow.innerHTML = parts.join("");
  els.niche.classList.toggle("is-empty", !feature);
  setCaption();
  fitNiche();

  if (!state.shelfShown && feature && !reducedMotion()) {
    els.niche.classList.add("is-entering");
    setTimeout(() => els.niche.classList.remove("is-entering"), 1400 + i * 60);
  }
  state.shelfShown = true;
  els.surprise.hidden = books.length < 2;
}

// Spines that don't fit the shelf's width are left off, newest kept.
function fitNiche() {
  const row = els.nicheRow;
  const spines = [...row.querySelectorAll(".sb")];
  spines.forEach((li) => { li.hidden = false; });
  const room = row.clientWidth;
  if (!room) return;
  const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
  const fixed = [...row.querySelectorAll(".stack, .feature")];
  let used = fixed.reduce((sum, el) => sum + el.offsetWidth + gap, 0);
  for (const li of spines) {
    used += li.offsetWidth + gap;
    if (used - gap > room) li.hidden = true;
  }
}

function setCaption(book) {
  if (state.status !== "ready") return;
  if (!state.books.length) {
    els.caption.textContent = "The shelf is being stocked";
  } else if (!availableNewest().length) {
    els.caption.textContent = "Every book is out on loan right now";
  } else if (book) {
    els.caption.innerHTML = `<strong>${escapeHtml(book.title)}</strong>${book.author ? ` · ${escapeHtml(book.author)}` : ""}`;
  } else {
    els.caption.textContent = `Newest on the shelf · ${pointerHint}`;
  }
}

function nicheBook(target) {
  const item = target?.closest?.("[data-id]");
  if (!item || !els.nicheRow.contains(item)) return null;
  return state.books.find((b) => b.id === item.dataset.id) ?? null;
}

/* ---------- the full list ---------- */

function sortBooks(list) {
  if (state.sort === "title") {
    list.sort((a, b) => collator.compare(titleKey(a.title), titleKey(b.title)));
  } else if (state.sort === "author") {
    list.sort((a, b) => {
      if (!a.author !== !b.author) return a.author ? -1 : 1; // books without an author go last
      return collator.compare(surname(a.author), surname(b.author)) || collator.compare(titleKey(a.title), titleKey(b.title));
    });
  } else {
    list.sort(byNewest); // books without a date keep their order from the file
  }
  return list;
}

function visibleBooks() {
  const terms = searchTerms(state.query);
  let list = state.onlyAvailable ? state.books.filter((b) => !b.onLoan) : state.books.slice();
  let loose = false;
  if (terms.length) {
    const exact = list.filter((b) => matchesSearch(b.index, terms));
    if (exact.length) {
      list = exact;
    } else {
      list = list.filter((b) => matchesSearch(b.index, terms, { loose: true }));
      loose = list.length > 0;
    }
  }
  return { list: sortBooks(list), loose };
}

function cardMarkup(book, index) {
  const id = escapeHtml(book.id);
  return `<li class="book${book.onLoan ? " is-out" : ""}" data-id="${id}">
    <div class="book__stage">
      <span class="book__shadow" aria-hidden="true"></span>
      <div class="book__turn"><div class="book__tilt">${bookObject(book, { eager: index < 6 })}</div></div>
    </div>
    <h3 class="book__title"><a class="book__link" href="#/book/${encodeURIComponent(book.id)}" data-id="${id}">${escapeHtml(book.title)}</a></h3>
    ${book.author ? `<p class="book__by">${escapeHtml(book.author)}</p>` : ""}
    ${book.onLoan ? `<p class="book__out">On loan</p>` : ""}
    ${book.description ? `<p class="book__desc">${escapeHtml(book.description)}</p>` : ""}
  </li>`;
}

function skeletonMarkup(count = 12) {
  const card = `<li class="book book--skeleton" aria-hidden="true"><div class="cover"></div><span class="skel-line"></span><span class="skel-line skel-line--short"></span></li>`;
  return card.repeat(count);
}

function renderIntro() {
  if (state.status !== "ready") return;
  const total = state.books.length;
  const out = state.books.filter((b) => b.onLoan).length;
  const onShelf = total === 0
    ? `The shelf at ${NAME} is being stocked. Books appear here as soon as the librarian adds them.`
    : `${plural(total, "book")} at ${NAME}${out ? `, ${out} of them out on loan` : ""}.`;
  const how = total === 0 ? "" : BORROWING_OPEN
    ? " Pick one and ask the librarian for it on WhatsApp. You don't need an account."
    : " Have a look around: borrowing opens once the librarian connects WhatsApp.";
  els.introSub.textContent = onShelf + how;
}

function showNotice(html) {
  els.notice.innerHTML = html;
  els.notice.hidden = false;
}

function shortQuery() {
  const q = state.query.trim();
  return q.length > 40 ? `${q.slice(0, 40)}…` : q;
}

function renderShelf() {
  els.notice.hidden = true;
  els.matchNote.hidden = true;
  els.shelf.setAttribute("aria-busy", String(state.status === "loading"));

  if (state.status === "loading") {
    els.shelf.innerHTML = skeletonMarkup();
    els.count.textContent = "";
    return;
  }
  if (state.status === "error") {
    els.shelf.innerHTML = "";
    els.count.textContent = "";
    showNotice(`<h3>The shelf didn't load</h3>
      <p>Check your internet connection, then try again.</p>
      <button class="btn btn--quiet" type="button" data-action="retry">Try again</button>`);
    return;
  }

  const total = state.books.length;
  const { list, loose } = visibleBooks();
  els.shelf.innerHTML = list.map(cardMarkup).join("");
  els.count.textContent = list.length === total ? plural(total, "book") : `${list.length} of ${plural(total, "book")}`;

  if (loose) {
    els.matchNote.textContent = `Nothing matched “${shortQuery()}” exactly. These are close.`;
    els.matchNote.hidden = false;
  }
  if (total === 0) {
    showNotice(`<h3>No books yet</h3><p>Books appear here as soon as the librarian adds them.</p>`);
  } else if (list.length === 0 && state.query.trim()) {
    showNotice(`<h3>No books match “${escapeHtml(shortQuery())}”</h3>
      <p>Try a shorter word, or search by the author's surname.</p>
      <button class="btn btn--quiet" type="button" data-action="clear-search">Clear the search</button>`);
  } else if (list.length === 0) {
    showNotice(`<h3>Every book is out on loan</h3>
      <p>Show all the books to ask for one when it's back.</p>
      <button class="btn btn--quiet" type="button" data-action="show-all">Show all books</button>`);
  }
}

/* ---------- a book's page ---------- */

function bookUrl(id) {
  return `${location.origin}${location.pathname}#/book/${encodeURIComponent(id)}`;
}

function actionsMarkup(book, url) {
  const message = book.onLoan
    ? `Hi! I'd like to borrow “${book.title}” from ${NAME} when it's back.\n${url}`
    : `Hi! I'd like to borrow “${book.title}” from ${NAME}.\n${url}`;
  const borrow = whatsappUrl(config.whatsappNumber, message);
  const copy = `<button class="btn btn--quiet" type="button" data-copy="${escapeHtml(url)}">
      <svg class="icon" aria-hidden="true"><use href="#i-link"/></svg><span>Copy link</span>
    </button>`;
  if (!borrow) {
    return `<p class="detail__closed">Borrowing opens once the librarian connects WhatsApp. Until then you can save or share this book's link.</p>
      <div class="detail__actions">${copy}</div>`;
  }
  const label = book.onLoan ? "Ask for it on WhatsApp" : "Borrow on WhatsApp";
  const hint = book.onLoan
    ? "It's out on loan right now. WhatsApp opens with a message asking the librarian to keep it for you when it's back. Nothing is sent until you press send."
    : "WhatsApp opens with a message to the librarian that names this book. Nothing is sent until you press send.";
  return `<div class="detail__actions">
      <a class="btn btn--primary btn--wa" href="${escapeHtml(borrow)}" target="_blank" rel="noopener">
        <svg class="icon" aria-hidden="true"><use href="#i-whatsapp"/></svg>${label}</a>
      ${copy}
    </div>
    <p class="detail__hint">${hint}</p>`;
}

function detailMarkup(book) {
  const url = bookUrl(book.id);
  const added = formatDate(book.addedAt);
  const alt = book.image ? `Photo of the cover of ${book.title}` : "";
  const label = callNumber(book);
  return `
    <a class="back" href="#/" data-back><svg class="icon" aria-hidden="true"><use href="#i-arrow-left"/></svg>All books</a>
    <div class="detail__grid">
      <div class="detail__media">
        <div class="spin-stage" data-spin-stage>
          <span class="spin-stage__shadow" aria-hidden="true"></span>
          <div class="spin-view" data-morph><div class="spin-float"><div class="spin" data-spin>${bookObject(book, { eager: true, alt, back: backCover(book, NAME) })}</div></div></div>
        </div>
        <button class="text-btn spin-turn" type="button" data-action="turn">
          <svg class="icon" aria-hidden="true"><use href="#i-turn"/></svg><span>Turn it over</span>
        </button>
      </div>
      <div class="detail__head">
        <h1 class="detail__title" tabindex="-1">${escapeHtml(book.title)}</h1>
        ${book.author ? `<p class="detail__by">by ${escapeHtml(book.author)}</p>` : ""}
        <div class="detail__status">
          <p class="stamp stamp--${book.onLoan ? "out" : "in"}">${book.onLoan ? "On loan" : "Available"}</p>
          <p class="detail__meta">${[added && `Added ${escapeHtml(added)}`, label && `Shelf mark ${escapeHtml(label)}`].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div class="detail__body">
        ${actionsMarkup(book, url)}
        <h2 class="detail__about">About this book</h2>
        <div class="detail__desc">${paragraphs(book.description)}</div>
      </div>
    </div>`;
}

function detailStatusMarkup(title, text, action = "") {
  return `<a class="back" href="#/" data-back><svg class="icon" aria-hidden="true"><use href="#i-arrow-left"/></svg>All books</a>
    <div class="notice notice--left">
      <h1 class="detail__title detail__title--small" tabindex="-1">${title}</h1>
      <p>${text}</p>${action}
    </div>`;
}

function teardownDetail() {
  state.stopFloat?.();
  state.stopFloat = null;
  state.spin = null;
}

function setupBook({ morph }) {
  const stage = els.detail.querySelector("[data-spin-stage]");
  if (!stage) return;
  const turn = els.detail.querySelector('[data-action="turn"] span');
  state.spin = attachSpin(stage, stage.querySelector("[data-spin]"), {
    onFace(face) { turn.textContent = face === "back" ? "Turn to the front" : "Turn it over"; },
  });
  if (!reducedMotion()) {
    els.detail.classList.add(morph ? "is-morphing" : "is-arriving");
    setTimeout(() => els.detail.classList.remove("is-arriving", "is-morphing"), 1400);
    // The book floats gently while it's on screen.
    const observer = new IntersectionObserver(([entry]) => stage.classList.toggle("is-floating", entry.isIntersecting));
    observer.observe(stage);
    state.stopFloat = () => observer.disconnect();
  }
}

function showDetail(id, { morph = false } = {}) {
  teardownDetail();
  els.catalog.hidden = true;
  els.detail.hidden = false;
  state.openId = id;

  if (state.status === "loading") {
    els.detail.innerHTML = `<div class="detail__grid" aria-hidden="true"><div class="detail__media"><div class="cover cover--skeleton"></div></div></div>`;
    return;
  }
  if (state.status === "error") {
    els.detail.innerHTML = detailStatusMarkup("This book didn't load", "Check your internet connection, then try again.",
      `<button class="btn btn--quiet" type="button" data-action="retry">Try again</button>`);
  } else {
    const book = state.books.find((b) => b.id === id);
    if (book) {
      els.detail.innerHTML = detailMarkup(book);
      document.title = `${book.title} · ${NAME}`;
      state.lastOpenedId = id;
      setupBook({ morph });
    } else {
      els.detail.innerHTML = detailStatusMarkup("This book isn't on the shelf",
        "It may have been removed, or the link is incomplete. The full list has everything that's here now.",
        `<a class="btn btn--quiet" href="#/" data-back>See all books</a>`);
      document.title = NAME;
    }
  }
  window.scrollTo(0, 0);
  els.detail.querySelector("h1")?.focus({ preventScroll: true });
}

function showCatalog() {
  const wasOnDetail = !els.detail.hidden;
  teardownDetail();
  els.detail.hidden = true;
  els.detail.innerHTML = "";
  els.catalog.hidden = false;
  state.openId = null;
  document.title = NAME;
  if (wasOnDetail) {
    fitNiche();
    window.scrollTo(0, state.catalogScroll);
    if (state.lastOpenedId) {
      const link = els.shelf.querySelector(`.book__link[data-id="${CSS.escape(state.lastOpenedId)}"]`) ??
        els.nicheRow.querySelector(`[data-id="${CSS.escape(state.lastOpenedId)}"] a, a[data-id="${CSS.escape(state.lastOpenedId)}"]`);
      link?.focus({ preventScroll: true });
    }
  }
}

function currentBookId() {
  const match = location.hash.match(/^#\/book\/([^/?#]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/* ---------- moving between the list and a book ---------- */

function cardStage(id) {
  const card = els.shelf.querySelector(`.book[data-id="${CSS.escape(id)}"]`);
  return card?.querySelector(".book__stage") ?? null;
}

function inView(el) {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < innerHeight && rect.width > 0;
}

function route({ force = false, instant = false } = {}) {
  const hash = location.hash;
  if (hash && hash !== "#" && !hash.startsWith("#/")) return; // an anchor on the page, not a page

  const id = currentBookId();
  if (id && !force && state.openId === id) return;
  if (!id && !force && els.detail.hidden) return;

  const from = state.from;
  state.from = null;
  const canMorph = !instant && state.booted && TRANSITIONS && !reducedMotion() && !document.hidden;

  const change = (morph = false) => {
    if (id) {
      if (!els.catalog.hidden) {
        state.catalogScroll = window.scrollY;
        state.cameFromCatalog = state.booted;
      }
      showDetail(id, { morph });
    } else {
      showCatalog();
    }
    state.booted = true;
  };

  if (!canMorph) {
    change();
    return;
  }

  // The cover you picked grows into the book on its page, and shrinks back on the way out.
  const named = [];
  const name = (el) => {
    if (!el) return;
    el.style.viewTransitionName = "book";
    named.push(el);
  };
  let source = id ? from : els.detail.querySelector("[data-morph]");
  if (!inView(source)) source = null;
  name(source);
  const transition = document.startViewTransition(() => {
    named.forEach((el) => { el.style.viewTransitionName = ""; });
    named.length = 0;
    change(Boolean(source));
    if (!source) return;
    const target = id ? els.detail.querySelector("[data-morph]") : cardStage(state.lastOpenedId);
    if (inView(target)) name(target);
  });
  // A transition the browser cuts short (the phone turned, say) still changes the page.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {}).finally(() => named.forEach((el) => { el.style.viewTransitionName = ""; }));
}

/* ---------- actions ---------- */

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
    area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

function goBack(event) {
  if (state.cameFromCatalog) {
    event?.preventDefault();
    state.cameFromCatalog = false;
    history.back();
  }
}

function openBook(id) {
  location.hash = `#/book/${encodeURIComponent(id)}`;
}

function surprise() {
  const pool = availableNewest();
  if (!pool.length) return;
  const others = pool.filter((b) => b.id !== state.lastOpenedId);
  const pick = (others.length ? others : pool)[Math.floor(Math.random() * (others.length || pool.length))];
  const onShelf = els.nicheRow.querySelector(`[data-id="${CSS.escape(pick.id)}"]:not([hidden])`);
  if (reducedMotion() || !onShelf || !inView(els.niche)) {
    openBook(pick.id);
    return;
  }
  // Take it off the shelf first, then open it.
  onShelf.classList.add("is-picked");
  setCaption(pick);
  els.niche.classList.add("is-picking");
  setTimeout(() => {
    els.niche.classList.remove("is-picking");
    onShelf.classList.remove("is-picked");
    openBook(pick.id);
  }, 900);
}

document.addEventListener("click", async (event) => {
  // Remember which cover was clicked, so the page transition can grow it into the book.
  const link = event.target.closest(".book__link, .feature__link");
  if (link) {
    state.from = link.closest(".book")?.querySelector(".book__stage") ?? link.querySelector(".feature__stage");
    return;
  }

  const target = event.target.closest("[data-action], [data-back], [data-copy], .skip");
  if (!target) return;

  if (target.matches(".skip")) {
    // Move focus without touching the address, which may be a book's page.
    event.preventDefault();
    const goal = els.detail.hidden ? els.search : els.detail.querySelector("h1");
    goal?.focus();
  } else if (target.matches("[data-back]")) {
    goBack(event);
  } else if (target.dataset.action === "retry") {
    load();
  } else if (target.dataset.action === "browse") {
    els.toolbar.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    els.shelfTitle.setAttribute("tabindex", "-1");
    els.shelfTitle.focus({ preventScroll: true });
  } else if (target.dataset.action === "surprise") {
    surprise();
  } else if (target.dataset.action === "turn") {
    state.spin?.turnOver();
  } else if (target.dataset.action === "clear-search") {
    els.search.value = "";
    state.query = "";
    renderShelf();
    els.search.focus();
  } else if (target.dataset.action === "show-all") {
    setOnlyAvailable(false);
    els.onlyAvailable.focus();
  } else if (target.matches("[data-copy]")) {
    const ok = await copyText(target.dataset.copy);
    const label = target.querySelector("span");
    const icon = target.querySelector("use");
    label.textContent = ok ? "Link copied" : "Couldn't copy";
    if (ok) icon.setAttribute("href", "#i-check");
    clearTimeout(target.resetTimer);
    target.resetTimer = setTimeout(() => {
      label.textContent = "Copy link";
      icon.setAttribute("href", "#i-link");
    }, 2200);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !els.detail.hidden && !event.defaultPrevented) {
    if (state.cameFromCatalog) goBack(event);
    else location.hash = "#/";
  }
});

function setOnlyAvailable(value) {
  state.onlyAvailable = value;
  els.onlyAvailable.setAttribute("aria-pressed", String(value));
  renderShelf();
}

els.search.addEventListener("input", () => {
  state.query = els.search.value;
  renderShelf();
});

els.sort.addEventListener("change", () => {
  state.sort = els.sort.value;
  renderShelf();
});

els.onlyAvailable.addEventListener("click", () => setOnlyAvailable(!state.onlyAvailable));

// The caption under the display shelf names the book you point at.
for (const type of ["pointerover", "focusin"]) {
  els.nicheRow.addEventListener(type, (event) => {
    const book = nicheBook(event.target);
    if (book) setCaption(book);
  });
}
els.nicheRow.addEventListener("pointerleave", () => setCaption());
els.nicheRow.addEventListener("focusout", (event) => {
  if (!els.nicheRow.contains(event.relatedTarget)) setCaption();
});

window.addEventListener("hashchange", () => route());
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
new ResizeObserver(() => { if (!els.catalog.hidden) fitNiche(); }).observe(els.niche);

watchCoverErrors();
watchPhotoColors();
attachTilt(els.shelf);
attachParallax(els.niche, els.scene);
applyLibraryDetails();
route({ instant: true });
load();
