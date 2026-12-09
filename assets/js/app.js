// The public shelf: lists the books, searches them, and opens a book's page with its
// "Borrow on WhatsApp" link. Book pages live at #/book/<id> so they can be shared.

import config from "../../config.js";
import {
  BOOKS_PATH, coverMarkup, escapeHtml, fold, formatDate, libraryName, paragraphs,
  parseBooks, watchCoverErrors, whatsappUrl,
} from "./shared.js";

const NAME = libraryName(config);
const $ = (selector) => document.querySelector(selector);
const els = {
  catalog: $("#catalog"),
  detail: $("#detail"),
  shelf: $("#shelf"),
  notice: $("#notice"),
  count: $("#count"),
  search: $("#search"),
  sort: $("#sort"),
  introSub: $("#intro-sub"),
};

const state = {
  status: "loading", // loading | ready | error
  books: [],
  query: "",
  sort: "newest",
  openId: null,
  lastOpenedId: null,
  catalogScroll: 0,
  cameFromCatalog: false,
  booted: false,
};

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const sortKey = (title) => title.replace(/^(the|a|an)\s+/i, "");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* ---------- setup ---------- */

function applyLibraryDetails() {
  document.title = NAME;
  document.querySelectorAll("[data-library-name]").forEach((el) => { el.textContent = NAME; });
  const general = whatsappUrl(config.whatsappNumber, `Hi! I have a question about ${NAME}.`);
  if (general) {
    document.querySelectorAll("[data-wa-general]").forEach((a) => { a.href = general; a.hidden = false; });
    document.querySelectorAll("[data-wa-general-wrap]").forEach((el) => { el.hidden = false; });
  }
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
    state.books.forEach((book) => { book.haystack = fold(`${book.title}\n${book.description}`); });
    state.status = "ready";
  } catch (error) {
    console.error("Could not load the books", error);
    state.status = "error";
  }
  renderIntro();
  renderShelf();
  route({ force: true });
}

/* ---------- the shelf ---------- */

function visibleBooks() {
  const terms = fold(state.query).split(/\s+/).filter(Boolean);
  const list = terms.length
    ? state.books.filter((book) => terms.every((term) => book.haystack.includes(term)))
    : state.books.slice();
  if (state.sort === "title") {
    list.sort((a, b) => collator.compare(sortKey(a.title), sortKey(b.title)));
  } else {
    // Newest first; books without a date keep their order from the file.
    list.sort((a, b) => (b.addedAt || "").localeCompare(a.addedAt || ""));
  }
  return list;
}

function cardMarkup(book, index) {
  return `<li class="book">
    ${coverMarkup(book, { eager: index < 6 })}
    <h3 class="book__title"><a class="book__link" href="#/book/${encodeURIComponent(book.id)}" data-id="${escapeHtml(book.id)}">${escapeHtml(book.title)}</a></h3>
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
  els.introSub.textContent = total === 0
    ? `The shelf at ${NAME} is being stocked. Books appear here as soon as the librarian adds them.`
    : `${plural(total, "book")} on the shelf at ${NAME}. Pick one and ask the librarian for it on WhatsApp; you don't need an account.`;
}

function showNotice(html) {
  els.notice.innerHTML = html;
  els.notice.hidden = false;
}

function renderShelf() {
  els.notice.hidden = true;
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
  const list = visibleBooks();
  els.shelf.innerHTML = list.map(cardMarkup).join("");
  els.count.textContent = list.length === total ? plural(total, "book") : `${list.length} of ${plural(total, "book")}`;

  if (total === 0) {
    showNotice(`<h3>No books yet</h3><p>Books appear here as soon as the librarian adds them.</p>`);
  } else if (list.length === 0) {
    showNotice(`<h3>No books match “${escapeHtml(state.query.trim())}”</h3>
      <p>Try a shorter word, or search by the author's name.</p>
      <button class="btn btn--quiet" type="button" data-action="clear-search">Clear the search</button>`);
  }
}

/* ---------- a book's page ---------- */

function bookUrl(id) {
  return `${location.origin}${location.pathname}#/book/${encodeURIComponent(id)}`;
}

function detailMarkup(book) {
  const url = bookUrl(book.id);
  const borrow = whatsappUrl(config.whatsappNumber, `Hi! I'd like to borrow “${book.title}” from ${NAME}.\n${url}`);
  const added = formatDate(book.addedAt);
  const backLabel = `<svg class="icon" aria-hidden="true"><use href="#i-arrow-left"/></svg>All books`;
  return `
    <a class="back" href="#/" data-back>${backLabel}</a>
    <div class="detail__grid">
      <div class="detail__cover">${coverMarkup(book, { eager: true, alt: `Photo of ${book.title}` })}</div>
      <div class="detail__body">
        <h1 class="detail__title" tabindex="-1">${escapeHtml(book.title)}</h1>
        ${added ? `<p class="detail__meta">Added ${escapeHtml(added)}</p>` : ""}
        <div class="detail__desc">${paragraphs(book.description)}</div>
        <div class="detail__actions">
          ${borrow
            ? `<a class="btn btn--primary btn--wa" href="${escapeHtml(borrow)}" target="_blank" rel="noopener">
                 <svg class="icon" aria-hidden="true"><use href="#i-whatsapp"/></svg>Borrow on WhatsApp</a>`
            : `<p class="detail__closed">Borrowing opens once the librarian adds a WhatsApp number to the site.</p>`}
          <button class="btn btn--quiet" type="button" data-copy="${escapeHtml(url)}">
            <svg class="icon" aria-hidden="true"><use href="#i-link"/></svg><span>Copy link</span>
          </button>
        </div>
        ${borrow ? `<p class="detail__hint">WhatsApp opens with a message to the librarian that names this book. Nothing is sent until you press send.</p>` : ""}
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

function showDetail(id) {
  els.catalog.hidden = true;
  els.detail.hidden = false;
  state.openId = id;

  if (state.status === "loading") {
    els.detail.innerHTML = `<div class="detail__grid" aria-hidden="true"><div class="detail__cover"><div class="cover cover--skeleton"></div></div></div>`;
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
  els.detail.hidden = true;
  els.detail.innerHTML = "";
  els.catalog.hidden = false;
  state.openId = null;
  document.title = NAME;
  if (wasOnDetail) {
    window.scrollTo(0, state.catalogScroll);
    if (state.lastOpenedId) {
      const link = els.shelf.querySelector(`[data-id="${CSS.escape(state.lastOpenedId)}"]`);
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

function route({ force = false } = {}) {
  const id = currentBookId();
  if (id) {
    if (!force && state.openId === id) return;
    if (!els.catalog.hidden) {
      state.catalogScroll = window.scrollY;
      state.cameFromCatalog = state.booted;
    }
    showDetail(id);
  } else {
    showCatalog();
  }
  state.booted = true;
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

document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-action], [data-back], [data-copy]");
  if (!target) return;

  if (target.matches("[data-back]")) {
    goBack(event);
  } else if (target.dataset.action === "retry") {
    load();
  } else if (target.dataset.action === "clear-search") {
    els.search.value = "";
    state.query = "";
    renderShelf();
    els.search.focus();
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

els.search.addEventListener("input", () => {
  state.query = els.search.value;
  renderShelf();
});

els.sort.addEventListener("change", () => {
  state.sort = els.sort.value;
  renderShelf();
});

window.addEventListener("hashchange", () => route());
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

watchCoverErrors();
applyLibraryDetails();
route();
load();
