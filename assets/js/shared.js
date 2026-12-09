// Helpers shared by the public shelf (app.js) and the librarian page (admin.js).

export const BOOKS_PATH = "data/books.json";
export const IMAGE_DIR = "images/books";

// Book-cloth colours for books without a photo. All carry cream type at 4.5:1 or better.
const CLOTHS = [
  "#2e5b44", // pine
  "#7a2e2e", // oxblood
  "#24385a", // navy
  "#7c561b", // ochre
  "#1f5a5e", // teal
  "#8e4129", // brick
  "#4f5a26", // olive
  "#3f5470", // slate blue
  "#33322e", // charcoal
  "#5b3a29", // walnut
];

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

// The same title always gets the same cloth (FNV-1a, then a murmur finaliser to spread it).
export function clothFor(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text).toLowerCase()) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return CLOTHS[(h >>> 0) % CLOTHS.length];
}

// Title size on a cloth cover, in % of the cover's width: big for short titles, smaller when the
// longest word would not fit the frame or the title runs long.
function titleFit(title) {
  const words = String(title).split(/\s+/).filter(Boolean);
  const longest = Math.max(1, ...words.map((w) => [...w].length));
  const total = [...String(title)].length;
  let size = Math.min(11, 62 / (longest * 0.6));
  if (total > 36) size = Math.min(size, 9);
  if (total > 64) size = Math.min(size, 7.5);
  return Math.max(5.5, Math.round(size * 100) / 100);
}

// Only paths the librarian page writes are trusted as image sources.
export function isSafeImagePath(path) {
  return typeof path === "string" && /^images\/books\/[A-Za-z0-9._-]+\.(webp|jpe?g|png|gif|avif)$/i.test(path);
}

export function normalizeBook(raw) {
  return {
    id: raw.id,
    title: String(raw.title).trim(),
    description: typeof raw.description === "string" ? raw.description.trim() : "",
    image: isSafeImagePath(raw.image) ? raw.image : null,
    addedAt: typeof raw.addedAt === "string" ? raw.addedAt : null,
  };
}

export function isBookRecord(raw) {
  return Boolean(raw) && typeof raw === "object" && typeof raw.id === "string" && raw.id !== "" &&
    typeof raw.title === "string" && raw.title.trim() !== "";
}

// Accepts the parsed books.json ({ books: [...] } or a bare array) and returns display-ready books.
export function parseBooks(data) {
  const list = Array.isArray(data) ? data : Array.isArray(data?.books) ? data.books : [];
  return list.filter(isBookRecord).map(normalizeBook);
}

export function serializeBooks(books) {
  return JSON.stringify({ books }, null, 2) + "\n";
}

// Lower-case and drop Latin accents so "Cafe" finds "Café". Other scripts pass through unchanged.
export function fold(text) {
  return String(text ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function slugify(text) {
  const slug = fold(text).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return slug || "book";
}

export function randomId(length = 6) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function formatDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

// Blank lines start a new paragraph; single line breaks are kept.
export function paragraphs(text) {
  return String(text ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function whatsappUrl(number, message) {
  const digits = String(number ?? "").replace(/\D/g, "");
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function clothMarkup(title) {
  return `<div class="cover cover--cloth" style="--cloth:${clothFor(title)};--fit:${titleFit(title)}" aria-hidden="true">` +
    `<div class="cover__face"><span class="cover__title">${escapeHtml(title)}</span><span class="cover__rule"></span></div>` +
    `</div>`;
}

export function coverMarkup(book, { src = book.image, alt = "", eager = false } = {}) {
  if (!src) return clothMarkup(book.title);
  const loading = eager ? 'fetchpriority="high"' : 'loading="lazy"';
  return `<div class="cover cover--photo" data-title="${escapeHtml(book.title)}">` +
    `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" ${loading} decoding="async"></div>`;
}

// A photo that fails to load (say, one GitHub Pages hasn't published yet) becomes a cloth cover.
export function watchCoverErrors(root = document) {
  root.addEventListener("error", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const cover = img.closest(".cover--photo");
    if (cover) cover.outerHTML = clothMarkup(cover.dataset.title || "");
  }, true);
}

// Works out which repository stores the books: config.js first, then the GitHub Pages address.
export function resolveRepo(config) {
  const settings = config?.github ?? {};
  let owner = String(settings.owner ?? "").trim();
  let repo = String(settings.repo ?? "").trim();
  const branch = String(settings.branch ?? "").trim() || "main";
  const pages = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  if (pages && (!owner || !repo)) {
    const first = location.pathname.split("/").filter(Boolean)[0];
    owner ||= pages[1];
    repo ||= first && !first.includes(".") ? first : `${pages[1]}.github.io`;
  }
  return owner && repo ? { owner, repo, branch } : null;
}

export function libraryName(config) {
  return String(config?.libraryName ?? "").trim() || "Library";
}
