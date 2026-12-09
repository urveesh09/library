// The librarian page: connect once with a GitHub token, then add, edit and remove books.
// Every save is one commit to the repository; GitHub Pages republishes the shelf after it.

import config from "../../config.js";
import {
  IMAGE_DIR, coverMarkup, escapeHtml, formatDate, libraryName, matchesSearch, normalizeBook,
  randomId, resolveRepo, searchIndex, searchTerms, slugify, watchCoverErrors,
} from "./shared.js";
import { bookObject } from "./book3d.js";
import { createGitHub } from "./github.js";
import { ImageError, blobToBase64, formatBytes, prepareImage } from "./image.js";

const TOKEN_KEY = "library.githubToken";
const NAME = libraryName(config);
const REPO = resolveRepo(config);

const $ = (selector) => document.querySelector(selector);
const els = {
  setupNeeded: $("#setup-needed"),
  connect: $("#connect"),
  connectForm: $("#connect-form"),
  connectButton: $("#connect-button"),
  connectStatus: $("#connect-status"),
  token: $("#token"),
  tokenLink: $("#token-link"),
  workspace: $("#workspace"),
  form: $("#book-form"),
  formTitle: $("#form-title"),
  title: $("#title"),
  author: $("#author"),
  description: $("#description"),
  onLoan: $("#on-loan"),
  preview: $("#form-preview"),
  guard: $("#draft-guard"),
  guardText: $("#draft-guard-text"),
  guardKeep: $("#draft-keep"),
  guardDiscard: $("#draft-discard"),
  photoInput: $("#photo"),
  drop: $("#drop"),
  photoAction: $("#photo-action"),
  photoPreview: $("#photo-preview"),
  previewThumb: $("#photo-thumb"),
  previewName: $("#photo-name"),
  previewMeta: $("#photo-meta"),
  photoReplace: $("#photo-replace"),
  photoRemove: $("#photo-remove"),
  photoNote: $("#photo-note"),
  photoUndo: $("#photo-undo"),
  submit: $("#submit"),
  cancelEdit: $("#cancel-edit"),
  formStatus: $("#form-status"),
  rows: $("#rows"),
  rowsNote: $("#rows-note"),
  listCount: $("#list-count"),
  filter: $("#filter"),
  deviceNote: $("#device-note"),
  repoLink: $("#repo-link"),
  disconnect: $("#disconnect"),
};

const state = {
  gh: null,
  books: [], // raw records from books.json
  headSha: null,
  listStatus: "idle", // idle | loading | ready | error
  listError: "",
  editingId: null,
  // photo.mode: none (no photo) | keep (editing, keep the saved one) | new (just chosen) | remove (editing, drop the saved one)
  photo: { mode: "none" },
  photoWorking: false,
  photoRequest: 0,
  busy: false,
  confirmId: null,
  pendingEditId: null, // a book waiting to be edited while the form has unsaved changes
  filter: "",
};

class NoticeError extends Error {}

/* ---------- token storage ---------- */

function readToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}
function saveToken(token) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* private mode: works for this visit only */ }
}
function clearToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* nothing stored */ }
}

/* ---------- messages ---------- */

const ICONS = {
  ok: '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>',
  error: '<svg class="icon" aria-hidden="true"><use href="#i-alert"/></svg>',
  working: '<span class="spinner" aria-hidden="true"></span>',
};

function setStatus(el, kind, html) {
  el.className = kind ? `status status--${kind}` : "status";
  el.innerHTML = kind ? `${ICONS[kind]}<span>${html}</span>` : "";
}

function explain(error) {
  if (error instanceof NoticeError) return escapeHtml(error.message);
  const where = `<strong>${escapeHtml(`${REPO.owner}/${REPO.repo}`)}</strong>`;
  switch (error?.status) {
    case 0:
      return "Couldn't reach GitHub. Check the internet connection and try again.";
    case -1:
      return `${escapeHtml(error.message)}, so nothing was saved. Fix that file on GitHub, then try again.`;
    case 401:
      return "GitHub didn't accept this token. It may be mistyped, or it has expired. Create a new one and paste it in.";
    case 403:
      if (/rate limit/i.test(error.message)) return "GitHub is limiting requests for a moment. Wait a minute, then try again.";
      return `This token can't save to ${where}. On GitHub, edit the token: give it access to this repository and set Contents to “Read and write”.`;
    case 404:
      return `GitHub can't find ${where} (branch <strong>${escapeHtml(REPO.branch)}</strong>) for this token. Check the token's repository access and the names in config.js.`;
    case 409:
    case 422:
      return "The library changed on GitHub while saving. Try again.";
    default:
      return error?.message
        ? `GitHub replied: “${escapeHtml(error.message)}”. Try again in a moment.`
        : "Something went wrong. Try again.";
  }
}

/* ---------- connecting ---------- */

function showOnly(section) {
  for (const el of [els.setupNeeded, els.connect, els.workspace]) el.hidden = el !== section;
  els.deviceNote.hidden = section !== els.workspace;
}

function showConnect(message = "") {
  state.gh = null;
  showOnly(els.connect);
  setStatus(els.connectStatus, message ? "error" : "", message);
}

async function connect(token) {
  const gh = createGitHub({ ...REPO, token });
  setStatus(els.connectStatus, "working", "Checking the token with GitHub…");
  els.connectButton.disabled = true;
  try {
    const { books, headSha } = await gh.loadBooks();
    saveToken(token);
    els.token.value = "";
    state.gh = gh;
    state.books = books;
    state.headSha = headSha;
    state.listStatus = "ready";
    setStatus(els.connectStatus, "", "");
    openWorkspace();
    els.title.focus();
  } catch (error) {
    setStatus(els.connectStatus, "error", explain(error));
  } finally {
    els.connectButton.disabled = false;
  }
}

function openWorkspace() {
  showOnly(els.workspace);
  renderRows();
  updatePreview();
}

// The preview turns slowly, but only while it's on screen.
new IntersectionObserver(([entry]) => els.preview.classList.toggle("is-paused", !entry.isIntersecting)).observe(els.preview);

async function refresh() {
  state.listStatus = "loading";
  renderRows();
  try {
    const { books, headSha } = await state.gh.loadBooks();
    state.books = books;
    state.headSha = headSha;
    state.listStatus = "ready";
  } catch (error) {
    if (error.status === 401) {
      clearToken();
      showConnect("The saved token no longer works; it may have expired. Create a new one and paste it in.");
      return;
    }
    state.listStatus = "error";
    state.listError = explain(error);
  }
  renderRows();
}

/* ---------- the list of books ---------- */

function imageUrl(path) {
  if (!path) return null;
  // Straight from the latest commit, so a new photo shows before GitHub Pages republishes.
  const repoPath = [REPO.owner, REPO.repo].map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${repoPath}/${state.headSha}/${path}`;
}

function rowMarkup(raw) {
  const book = normalizeBook(raw);
  const editing = state.editingId === book.id;
  const confirming = state.confirmId === book.id;
  const added = formatDate(book.addedAt);
  const id = escapeHtml(book.id);
  const title = escapeHtml(book.title);

  let meta = [book.author, added && `Added ${added}`].filter(Boolean).map(escapeHtml).join(" · ");
  if (editing) meta = "Editing now";
  if (confirming) meta = "Remove this book and its photo?";
  const out = book.onLoan && !confirming ? `<span class="tag tag--out">On loan</span>` : "";

  const actions = confirming
    ? `<button class="text-btn" type="button" data-action="keep" data-id="${id}">Keep</button>
       <button class="btn btn--danger btn--small" type="button" data-action="confirm-remove" data-id="${id}" aria-label="Remove ${title} for good">Remove</button>`
    : `<button class="text-btn" type="button" data-action="edit" data-id="${id}" aria-label="Edit ${title}">Edit</button>
       <button class="text-btn" type="button" data-action="loan" data-id="${id}" aria-label="${book.onLoan ? `Mark ${title} as returned` : `Mark ${title} as on loan`}">${book.onLoan ? "Mark returned" : "Mark on loan"}</button>
       <button class="text-btn text-btn--danger" type="button" data-action="remove" data-id="${id}" aria-label="Remove ${title}">Remove</button>`;

  return `<li class="row${editing ? " is-editing" : ""}${confirming ? " is-confirming" : ""}${book.onLoan ? " is-out" : ""}" data-id="${id}">
    ${coverMarkup(book, { src: imageUrl(book.image) })}
    <div><p class="row__title">${title}${out}</p><p class="row__meta">${meta}</p></div>
    <div class="row__actions">${actions}</div>
  </li>`;
}

function renderRows() {
  const total = state.books.length;
  els.listCount.textContent = state.listStatus === "ready" ? `${total} ${total === 1 ? "book" : "books"}` : "";
  els.rowsNote.hidden = true;

  if (state.listStatus === "loading") {
    els.rows.innerHTML = "";
    els.rowsNote.innerHTML = "Loading the shelf from GitHub…";
    els.rowsNote.hidden = false;
    return;
  }
  if (state.listStatus === "error") {
    els.rows.innerHTML = "";
    els.rowsNote.innerHTML = `<p>${state.listError}</p><button class="btn btn--quiet btn--small" type="button" data-action="reload">Try again</button>`;
    els.rowsNote.hidden = false;
    return;
  }

  const terms = searchTerms(state.filter);
  const list = terms.length
    ? state.books.filter((b) => matchesSearch(searchIndex(b.title, typeof b.author === "string" ? b.author : ""), terms))
    : state.books;
  els.rows.innerHTML = list.map(rowMarkup).join("");

  if (total === 0) {
    els.rowsNote.textContent = "The shelf is empty. Books you add appear here and on the public page.";
    els.rowsNote.hidden = false;
  } else if (list.length === 0) {
    els.rowsNote.textContent = `No titles or authors match “${state.filter.trim()}”.`;
    els.rowsNote.hidden = false;
  }
  setBusy(state.busy);
}

/* ---------- the form ---------- */

function cleanTitle(value) {
  return value.replace(/\s+/g, " ").trim();
}

function cleanDescription(value) {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n").map((line) => line.replace(/[ \t]+$/g, "")).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function setFieldError(name, message) {
  const field = els.form.querySelector(`[data-field="${name}"]`);
  const error = $(`#${name}-error`);
  field.classList.toggle("has-error", Boolean(message));
  error.hidden = !message;
  error.innerHTML = message ? `${ICONS.error}<span>${escapeHtml(message)}</span>` : "";
  const control = name === "photo" ? els.photoInput : els[name];
  if (message) control.setAttribute("aria-invalid", "true");
  else control.removeAttribute("aria-invalid");
}

function setBusy(busy) {
  state.busy = busy;
  for (const el of [els.title, els.author, els.description, els.onLoan, els.photoInput, els.submit, els.cancelEdit,
    els.photoReplace, els.photoRemove, els.photoUndo, els.disconnect, els.guardDiscard]) el.disabled = busy;
  els.rows.querySelectorAll("button").forEach((b) => { b.disabled = busy; });
}

function revokePreview(photo) {
  if (photo?.mode === "new" && photo.url) URL.revokeObjectURL(photo.url);
}

function setPhoto(next) {
  if (state.photo !== next && state.photo.url !== next.url) revokePreview(state.photo);
  state.photo = next;
  renderPhoto();
  updatePreview();
}

/* The book as borrowers will see it, turning slowly while you type. */
let previewFrame = 0;
function updatePreview() {
  if (previewFrame) return;
  previewFrame = requestAnimationFrame(() => {
    previewFrame = 0;
    const photo = state.photo;
    const book = {
      id: state.editingId || "new-book",
      title: cleanTitle(els.title.value) || "Title",
      author: cleanTitle(els.author.value),
      description: "",
      image: null,
      color: photo.mode === "new" ? photo.color : null,
      onLoan: els.onLoan.checked,
    };
    const src = photo.mode === "new" || photo.mode === "keep" ? photo.url : null;
    if (photo.mode === "keep") {
      const raw = state.books.find((b) => b.id === state.editingId);
      if (raw) book.color = normalizeBook(raw).color;
    }
    els.preview.innerHTML = `<div class="form-preview__stage"><div class="form-preview__spin">${bookObject(book, { src })}</div></div>`;
    els.preview.classList.toggle("is-empty", !els.title.value.trim());
  });
}

function renderPhoto() {
  const { photo } = state;
  const showPreview = photo.mode === "new" || photo.mode === "keep";
  els.photoPreview.hidden = !showPreview;
  els.drop.hidden = showPreview;
  els.photoNote.hidden = photo.mode !== "remove";
  els.drop.classList.toggle("is-working", state.photoWorking);
  els.photoAction.textContent = state.photoWorking ? "Preparing the photo" : "Take or choose a photo";

  if (showPreview) {
    els.previewThumb.innerHTML = coverMarkup({ title: els.title.value || "Book" }, { src: photo.url, alt: "Preview of the photo" });
    els.previewName.textContent = photo.mode === "new" ? "New photo" : "Current photo";
    els.previewMeta.textContent = photo.mode === "new"
      ? `${photo.width} × ${photo.height} px · ${formatBytes(photo.blob.size)}`
      : "Saved with this book";
  }
}

async function handleFile(file) {
  if (!file || state.busy) return;
  setFieldError("photo", "");
  const request = ++state.photoRequest;
  state.photoWorking = true;
  renderPhoto();
  try {
    const result = await prepareImage(file);
    if (request !== state.photoRequest) return; // a newer photo was picked meanwhile
    setPhoto({ mode: "new", ...result, url: URL.createObjectURL(result.blob) });
  } catch (error) {
    if (request !== state.photoRequest) return;
    const code = error instanceof ImageError ? error.code : "unreadable";
    setFieldError("photo", code === "too-large"
      ? "That file is over 40 MB. Choose a smaller photo."
      : "This file couldn't be read as a photo. Try a JPG, PNG or WebP picture.");
  } finally {
    if (request === state.photoRequest) {
      state.photoWorking = false;
      renderPhoto();
    }
    els.photoInput.value = "";
  }
}

function resetForm() {
  state.editingId = null;
  state.photoRequest += 1;
  state.photoWorking = false;
  els.form.reset();
  hideGuard();
  setPhoto({ mode: "none" });
  ["title", "description", "photo"].forEach((name) => setFieldError(name, ""));
  els.formTitle.textContent = "Add a book";
  els.submit.textContent = "Add to the shelf";
  els.cancelEdit.hidden = true;
}

function startEdit(id) {
  const raw = state.books.find((b) => b.id === id);
  if (!raw || state.busy) return;
  const book = normalizeBook(raw);
  resetForm();
  state.editingId = id;
  state.confirmId = null;
  els.title.value = book.title;
  els.author.value = book.author;
  els.description.value = book.description;
  els.onLoan.checked = book.onLoan;
  setPhoto(book.image ? { mode: "keep", url: imageUrl(book.image) } : { mode: "none" });
  els.formTitle.textContent = "Edit book";
  els.submit.textContent = "Save changes";
  els.cancelEdit.hidden = false;
  setStatus(els.formStatus, "", "");
  renderRows();
  els.form.closest(".panel").scrollIntoView({ behavior: "smooth", block: "start" });
  els.title.focus({ preventScroll: true });
}

function isDirty() {
  if (state.busy) return true;
  if (state.editingId) {
    const raw = state.books.find((b) => b.id === state.editingId);
    if (!raw) return false;
    const book = normalizeBook(raw);
    return cleanTitle(els.title.value) !== book.title ||
      cleanTitle(els.author.value) !== book.author ||
      cleanDescription(els.description.value) !== book.description ||
      els.onLoan.checked !== book.onLoan ||
      state.photo.mode === "new" || state.photo.mode === "remove";
  }
  return Boolean(els.title.value.trim() || els.author.value.trim() || els.description.value.trim() ||
    els.onLoan.checked || state.photo.mode === "new");
}

/* ---------- unsaved changes ---------- */

function draftName() {
  const title = cleanTitle(els.title.value);
  if (state.editingId) {
    const raw = state.books.find((b) => b.id === state.editingId);
    return `your changes to “${escapeHtml(raw ? normalizeBook(raw).title : title)}”`;
  }
  return title ? `the new book “${escapeHtml(title)}”` : "the new book you started";
}

// Switching to another book would throw the form away: ask first.
function requestEdit(id) {
  if (state.busy) return;
  if (id === state.editingId) {
    els.title.focus();
    return;
  }
  if (!isDirty()) {
    startEdit(id);
    return;
  }
  const raw = state.books.find((b) => b.id === id);
  if (!raw) return;
  state.pendingEditId = id;
  els.guardText.innerHTML = `You haven't saved ${draftName()}. Discard ${state.editingId ? "them" : "it"} and edit “${escapeHtml(normalizeBook(raw).title)}” instead?`;
  els.guard.hidden = false;
  els.form.closest(".panel").scrollIntoView({ behavior: "smooth", block: "start" });
  els.guardKeep.focus({ preventScroll: true });
}

function hideGuard() {
  state.pendingEditId = null;
  els.guard.hidden = true;
}

function withLoan(record, onLoan) {
  const next = { ...record };
  if (onLoan) next.onLoan = true;
  else delete next.onLoan;
  return next;
}

function withAuthor(record, author) {
  const next = { ...record };
  if (author) next.author = author;
  else delete next.author;
  return next;
}

function shelfLink(id, label) {
  return `<a href="./#/book/${encodeURIComponent(id)}" target="_blank" rel="noopener">${label}</a>`;
}

async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;

  const title = cleanTitle(els.title.value);
  const author = cleanTitle(els.author.value);
  const description = cleanDescription(els.description.value);
  const onLoan = els.onLoan.checked;
  setFieldError("title", title ? "" : "Add the book's title.");
  setFieldError("description", description ? "" : "Add a short description, so borrowers know what the book is about.");
  if (!title) { els.title.focus(); return; }
  if (!description) { els.description.focus(); return; }
  if (state.photoWorking) {
    setStatus(els.formStatus, "working", "Wait a moment: the photo is still being prepared.");
    return;
  }

  const editingId = state.editingId;
  const photo = state.photo;
  const now = new Date().toISOString();
  const id = editingId || `${slugify(title)}-${randomId(5)}`;
  const newImage = photo.mode === "new" ? `${IMAGE_DIR}/${id}-${randomId(4)}.${photo.ext}` : null;

  setBusy(true);
  setStatus(els.formStatus, "working", editingId ? "Saving your changes to GitHub…" : `Adding “${escapeHtml(title)}” to the shelf…`);

  try {
    const files = newImage ? [{ path: newImage, base64: await blobToBase64(photo.blob) }] : [];
    const result = await state.gh.commit({
      message: `${editingId ? "Update" : "Add"} book: ${title}`,
      files,
      change(current) {
        const books = current.slice();
        if (!editingId) {
          let record = withAuthor({ id, title }, author);
          record = { ...record, description, image: newImage };
          if (newImage && photo.color) record.color = photo.color;
          books.unshift(withLoan({ ...record, addedAt: now }, onLoan));
          return { books };
        }
        const index = books.findIndex((b) => b && b.id === editingId);
        if (index === -1) throw new NoticeError("This book was removed from the shelf in the meantime, so the changes weren't saved.");
        const old = books[index];
        let updated = withLoan(withAuthor({ ...old, title, description, updatedAt: now }, author), onLoan);
        const remove = [];
        if (photo.mode === "new" || photo.mode === "remove") {
          if (old.image) remove.push(old.image);
          updated.image = newImage;
          delete updated.color;
          if (newImage && photo.color) updated.color = photo.color;
        }
        books[index] = updated;
        return { books, remove };
      },
    });

    state.books = result.books;
    state.headSha = result.headSha;
    resetForm();
    renderRows();
    setStatus(els.formStatus, "ok",
      `${editingId ? "Saved the changes to" : "Added"} “${escapeHtml(title)}”. The public shelf shows it in a minute or two, once GitHub Pages republishes. ${shelfLink(id, "Open its page")}`);
    els.title.focus();
  } catch (error) {
    if (error.status === 401) {
      clearToken();
      showConnect("The saved token no longer works; it may have expired. Create a new one and paste it in. Your book wasn't saved.");
      return;
    }
    setStatus(els.formStatus, "error", explain(error));
  } finally {
    setBusy(false);
  }
}

async function removeBook(id) {
  const raw = state.books.find((b) => b.id === id);
  if (!raw || state.busy) return;
  const title = normalizeBook(raw).title;
  setBusy(true);
  setStatus(els.formStatus, "working", `Removing “${escapeHtml(title)}”…`);
  try {
    const result = await state.gh.commit({
      message: `Remove book: ${title}`,
      change(current) {
        const books = current.slice();
        const index = books.findIndex((b) => b && b.id === id);
        if (index === -1) throw new NoticeError(`“${title}” was already removed.`);
        const [old] = books.splice(index, 1);
        return { books, remove: old.image ? [old.image] : [] };
      },
    });
    state.books = result.books;
    state.headSha = result.headSha;
    state.confirmId = null;
    if (state.editingId === id) resetForm();
    renderRows();
    setStatus(els.formStatus, "ok", `Removed “${escapeHtml(title)}” from the shelf.`);
    $("#list-title").setAttribute("tabindex", "-1");
    $("#list-title").focus({ preventScroll: true });
  } catch (error) {
    state.confirmId = null;
    if (error.status === 401) {
      clearToken();
      showConnect("The saved token no longer works; it may have expired. Create a new one and paste it in.");
      return;
    }
    setStatus(els.formStatus, "error", explain(error));
    if (error instanceof NoticeError) await refresh();
    else renderRows();
  } finally {
    setBusy(false);
  }
}

async function toggleLoan(id) {
  const raw = state.books.find((b) => b.id === id);
  if (!raw || state.busy) return;
  const book = normalizeBook(raw);
  const onLoan = !book.onLoan;
  setBusy(true);
  setStatus(els.formStatus, "working", onLoan ? `Marking “${escapeHtml(book.title)}” as on loan…` : `Marking “${escapeHtml(book.title)}” as returned…`);
  try {
    const result = await state.gh.commit({
      message: `${onLoan ? "Lend" : "Return"} book: ${book.title}`,
      change(current) {
        const books = current.slice();
        const index = books.findIndex((b) => b && b.id === id);
        if (index === -1) throw new NoticeError(`“${book.title}” was removed from the shelf in the meantime.`);
        books[index] = withLoan({ ...books[index], updatedAt: new Date().toISOString() }, onLoan);
        return { books };
      },
    });
    state.books = result.books;
    state.headSha = result.headSha;
    // Keep an open edit of this book in step, unless the librarian already changed the box.
    if (state.editingId === id && els.onLoan.checked === book.onLoan) els.onLoan.checked = onLoan;
    renderRows();
    setStatus(els.formStatus, "ok", onLoan
      ? `“${escapeHtml(book.title)}” is marked as on loan. Borrowers can still ask to have it next.`
      : `“${escapeHtml(book.title)}” is back on the shelf.`);
    els.rows.querySelector(`[data-action="loan"][data-id="${CSS.escape(id)}"]`)?.focus();
  } catch (error) {
    if (error.status === 401) {
      clearToken();
      showConnect("The saved token no longer works; it may have expired. Create a new one and paste it in.");
      return;
    }
    setStatus(els.formStatus, "error", explain(error));
    if (error instanceof NoticeError) await refresh();
  } finally {
    setBusy(false);
  }
}

/* ---------- events ---------- */

els.connectForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const token = els.token.value.trim();
  if (!token) {
    setStatus(els.connectStatus, "error", "Paste the token from GitHub first.");
    els.token.focus();
    return;
  }
  connect(token);
});

els.form.addEventListener("submit", onSubmit);

els.title.addEventListener("input", () => {
  if (els.title.value.trim()) setFieldError("title", "");
  updatePreview();
});
els.author.addEventListener("input", updatePreview);
els.onLoan.addEventListener("change", updatePreview);

els.guardKeep.addEventListener("click", () => {
  hideGuard();
  els.title.focus();
});
els.guardDiscard.addEventListener("click", () => {
  const id = state.pendingEditId;
  hideGuard();
  if (id) startEdit(id);
});
els.description.addEventListener("input", () => {
  if (els.description.value.trim()) setFieldError("description", "");
});

els.photoInput.addEventListener("change", () => handleFile(els.photoInput.files?.[0]));
els.photoReplace.addEventListener("click", () => els.photoInput.click());
els.photoRemove.addEventListener("click", () => {
  state.photoRequest += 1;
  const editing = state.editingId && normalizeBook(state.books.find((b) => b.id === state.editingId) ?? { title: "" }).image;
  setPhoto({ mode: editing ? "remove" : "none" });
  els.photoInput.focus();
});
els.photoUndo.addEventListener("click", () => {
  const raw = state.books.find((b) => b.id === state.editingId);
  const book = raw ? normalizeBook(raw) : null;
  setPhoto(book?.image ? { mode: "keep", url: imageUrl(book.image) } : { mode: "none" });
});

els.drop.addEventListener("dragover", (event) => {
  event.preventDefault();
  els.drop.classList.add("is-over");
});
els.drop.addEventListener("dragleave", (event) => {
  if (!els.drop.contains(event.relatedTarget)) els.drop.classList.remove("is-over");
});
els.drop.addEventListener("drop", (event) => {
  event.preventDefault();
  els.drop.classList.remove("is-over");
  handleFile(event.dataTransfer?.files?.[0]);
});

els.cancelEdit.addEventListener("click", () => {
  const id = state.editingId;
  resetForm();
  setStatus(els.formStatus, "", "");
  renderRows();
  els.rows.querySelector(`[data-action="edit"][data-id="${CSS.escape(id)}"]`)?.focus();
});

els.rows.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button || state.busy) return;
  const { action, id } = button.dataset;
  if (action === "edit") requestEdit(id);
  if (action === "loan") toggleLoan(id);
  if (action === "remove") {
    state.confirmId = id;
    renderRows();
    els.rows.querySelector(`[data-action="keep"][data-id="${CSS.escape(id)}"]`)?.focus();
  }
  if (action === "keep") {
    state.confirmId = null;
    renderRows();
    els.rows.querySelector(`[data-action="remove"][data-id="${CSS.escape(id)}"]`)?.focus();
  }
  if (action === "confirm-remove") removeBook(id);
});

els.rowsNote.addEventListener("click", (event) => {
  if (event.target.closest('[data-action="reload"]')) refresh();
});

els.filter.addEventListener("input", () => {
  state.filter = els.filter.value;
  renderRows();
});

els.disconnect.addEventListener("click", () => {
  if (state.busy) return;
  clearToken();
  resetForm();
  state.books = [];
  state.listStatus = "idle";
  showConnect("");
  setStatus(els.connectStatus, "ok", "This device is disconnected. Paste a token to connect again.");
});

window.addEventListener("beforeunload", (event) => {
  if (!els.workspace.hidden && isDirty()) {
    event.preventDefault();
    event.returnValue = "";
  }
});

/* ---------- start ---------- */

function start() {
  document.title = `Librarian · ${NAME}`;
  document.querySelectorAll("[data-library-name]").forEach((el) => { el.textContent = NAME; });
  watchCoverErrors();

  if (!REPO) {
    showOnly(els.setupNeeded);
    return;
  }

  const full = `${REPO.owner}/${REPO.repo}`;
  document.querySelectorAll("[data-repo-name]").forEach((el) => { el.textContent = full; });
  document.querySelectorAll("[data-repo-short]").forEach((el) => { el.textContent = REPO.repo; });
  els.repoLink.href = `https://github.com/${full}`;

  const params = new URLSearchParams({
    name: `${NAME} librarian`.slice(0, 40),
    description: `Lets the librarian page add and edit books in ${full}.`,
    target_name: REPO.owner,
    contents: "write",
  });
  els.tokenLink.href = `https://github.com/settings/personal-access-tokens/new?${params}`;

  const token = readToken();
  if (!token) {
    showConnect("");
    return;
  }
  state.gh = createGitHub({ ...REPO, token });
  openWorkspace();
  refresh();
}

start();
