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

// A stable 32-bit number for a piece of text (FNV-1a, then a murmur finaliser to spread it).
export function hashText(text) {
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
  return h >>> 0;
}

// The same title always gets the same cloth.
export function clothFor(text) {
  return CLOTHS[hashText(text) % CLOTHS.length];
}

// The colour of a book's spine and back: the one saved with its photo, otherwise its cloth.
export function bookColor(book) {
  return book.color || clothFor(book.title);
}

// Title size on a cloth cover, in % of the cover's width: big for short titles, smaller when the
// longest word would not fit the frame or the title runs long.
export function titleFit(title) {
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

export function isSafeColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function normalizeBook(raw) {
  const image = isSafeImagePath(raw.image) ? raw.image : null;
  return {
    id: raw.id,
    title: String(raw.title).trim(),
    author: typeof raw.author === "string" ? raw.author.replace(/\s+/g, " ").trim() : "",
    description: typeof raw.description === "string" ? raw.description.trim() : "",
    image,
    color: image && isSafeColor(raw.color) ? raw.color.toLowerCase() : null,
    onLoan: raw.onLoan === true,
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

/* ---------- search ---------- */

const NOT_WORD = /[^\p{L}\p{N}]+/gu;

// Splits a search into terms: "A.P.J. Kalam" -> ["a", "p", "j", "kalam"].
export function searchTerms(query) {
  return fold(query).replace(NOT_WORD, " ").split(" ").filter(Boolean);
}

// What a book is searched by. "squeezed" drops spaces and dots, so "APJ" finds "A. P. J."
export function searchIndex(...parts) {
  const text = fold(parts.join(" ")).replace(NOT_WORD, " ").trim();
  return { text: ` ${text} `, squeezed: text.replace(/ /g, ""), words: [...new Set(text.split(" "))] };
}

// Edit distance with swaps (Damerau), giving up once it passes max.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      row.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

function termMatches(index, term, loose) {
  if (index.text.includes(term)) return true;
  if (term.length >= 3 && index.squeezed.includes(term)) return true;
  if (!loose || term.length < 4) return false;
  const max = term.length >= 8 ? 2 : 1;
  return index.words.some((word) => distance(term, word, max) <= max ||
    (word.length > term.length && term.length >= 5 && distance(term, word.slice(0, term.length), max) <= max));
}

// loose: also accept one typo (two in long words), for when nothing matches exactly.
export function matchesSearch(index, terms, { loose = false } = {}) {
  return terms.every((term) => termMatches(index, term, loose));
}

// Library-style call number for the spine label: the first letters of the author's surname.
export function callNumber(book) {
  const name = book.author ? book.author.replace(/\(.*?\)/g, "").trim().split(/\s+/).pop() : "";
  const source = name || String(book.title).replace(/^(the|a|an)\s+/i, "");
  const letters = [...fold(source).replace(NOT_WORD, "")].slice(0, 3).join("");
  return letters.toUpperCase();
}

/* ---------- colour from a photo ---------- */

const CREAM_RGB = [244, 236, 220];

function luminance([r, g, b]) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

// A spine colour from a photo's pixels (RGBA): its most characteristic colour, deep enough
// for cream lettering at 4.5:1.
export function spineColorFromPixels(data) {
  let r = 0, g = 0, b = 0, total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const max = Math.max(data[i], data[i + 1], data[i + 2]);
    const min = Math.min(data[i], data[i + 1], data[i + 2]);
    const weight = 0.12 + (max - min) / 255; // coloured ink counts for more than paper and shadow
    r += data[i] * weight;
    g += data[i + 1] * weight;
    b += data[i + 2] * weight;
    total += weight;
  }
  if (!total) return null;
  let [h, s, l] = rgbToHsl(r / total, g / total, b / total);
  s = Math.min(s, 0.5);
  l = Math.min(l, 0.4);
  let rgb = hslToRgb(h, s, l);
  while (contrast(rgb, CREAM_RGB) < 4.6 && l > 0.05) {
    l -= 0.025;
    rgb = hslToRgb(h, s, l);
  }
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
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
