// Reads and writes the library in its GitHub repository. Every change (book list plus photo)
// lands as one commit, built with the Git Data API so a half-finished save can never happen.

import { BOOKS_PATH, isBookRecord, isSafeImagePath, serializeBooks } from "./shared.js";

const API = "https://api.github.com";

export class GitHubError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
  }
}

export function createGitHub({ owner, repo, branch, token }) {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const branchPath = branch.split("/").map(encodeURIComponent).join("/");

  async function call(method, path, body, accept = "application/vnd.github+json") {
    let response;
    try {
      response = await fetch(API + path, {
        method,
        cache: "no-store",
        headers: {
          Accept: accept,
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new GitHubError("Network error", 0);
    }
    if (!response.ok) {
      let message = response.statusText;
      try {
        message = (await response.json()).message || message;
      } catch { /* not JSON */ }
      throw new GitHubError(message, response.status);
    }
    if (accept.includes("raw")) return response.text();
    return response.status === 204 ? null : response.json();
  }

  async function head() {
    const ref = await call("GET", `${base}/git/ref/heads/${branchPath}`);
    const commit = await call("GET", `${base}/git/commits/${ref.object.sha}`);
    return { sha: ref.object.sha, tree: commit.tree.sha };
  }

  // The raw list, extra fields included, so a save never drops data it doesn't know about.
  async function readBooks(sha) {
    let text;
    try {
      text = await call("GET", `${base}/contents/${BOOKS_PATH}?ref=${sha}`, null, "application/vnd.github.raw+json");
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new GitHubError(`${BOOKS_PATH} is not valid JSON`, -1);
    }
    const list = Array.isArray(data) ? data : data?.books;
    if (!Array.isArray(list)) throw new GitHubError(`${BOOKS_PATH} has no "books" list`, -1);
    return list;
  }

  async function loadBooks() {
    const current = await head();
    const books = await readBooks(current.sha);
    return { books: books.filter(isBookRecord), headSha: current.sha };
  }

  /**
   * files:  [{ path, base64 }] new files to add (uploaded once, reused on retries)
   * change: (currentBooks) => ({ books, remove: [paths] }), run against the latest list.
   *         It may run more than once if someone else saves at the same moment.
   */
  async function commit({ message, files = [], change }) {
    const blobs = [];
    for (const file of files) {
      const blob = await call("POST", `${base}/git/blobs`, { content: file.base64, encoding: "base64" });
      blobs.push({ path: file.path, mode: "100644", type: "blob", sha: blob.sha });
    }

    let lastError;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const current = await head();
      const { books, remove = [] } = change(await readBooks(current.sha));
      const entries = [
        { path: BOOKS_PATH, mode: "100644", type: "blob", content: serializeBooks(books) },
        ...blobs,
      ];
      const removals = remove.filter(isSafeImagePath)
        .map((path) => ({ path, mode: "100644", type: "blob", sha: null }));

      let tree;
      try {
        tree = await call("POST", `${base}/git/trees`, { base_tree: current.tree, tree: [...entries, ...removals] });
      } catch (error) {
        // A photo that was already deleted by hand makes the removal fail; save without it.
        if (error.status !== 422 || removals.length === 0) throw error;
        tree = await call("POST", `${base}/git/trees`, { base_tree: current.tree, tree: entries });
      }

      const created = await call("POST", `${base}/git/commits`, { message, tree: tree.sha, parents: [current.sha] });
      try {
        await call("PATCH", `${base}/git/refs/heads/${branchPath}`, { sha: created.sha, force: false });
        return { books: books.filter(isBookRecord), headSha: created.sha };
      } catch (error) {
        // 422: the branch moved on since we read it. Rebuild the change on top of the new state.
        if (error.status !== 422 && error.status !== 409) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  return { loadBooks, commit };
}
