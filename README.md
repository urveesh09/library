# Community Library

A small lending library on the web. Anyone can browse the shelf and ask to borrow a book on WhatsApp, without an account or a sign-up form. The librarian adds books from a simple page with a title, a description and an optional photo.

It is plain HTML, CSS and JavaScript, hosted free on GitHub Pages. There is no server and no database: **the repository is the database.**

```
index.html        the shelf: browse, search, open a book, "Borrow on WhatsApp"
admin.html        the librarian page: add, edit and remove books
config.js         library name, WhatsApp number, repository (the only file to edit)
data/books.json   the list of books
images/books/     book photos (resized in the browser to about 100-200 KB each)
assets/           styles and scripts
```

## How it works

- **Borrowing.** Each book has its own page (`…/#/book/<id>`). **Borrow on WhatsApp** opens WhatsApp with a message to the librarian that names the book and links to it. Nothing is sent until the borrower presses send.
- **Adding a book.** The librarian page saves through the GitHub API. Each save is **one commit** that updates `data/books.json` and adds or removes the photo together, so a half-saved book can't happen. If two people save at the same moment, the second save is redone on top of the first, so neither is lost.
- **Photos.** The photo is shrunk in the browser before upload: at most 1400 px on the long side, WebP (JPEG on older browsers), usually 100-200 KB. 500 books with photos come to roughly 50-100 MB, well inside GitHub's limits (repositories should stay under 1 GB; Pages serves 100 GB a month).
- **Books without a photo** get a cloth-bound cover drawn from the title, so the shelf still looks like a shelf.
- **Updates go live** a minute or two after a save, when GitHub Pages republishes. The librarian page shows changes at once.

## Setup

1. **Settings.** In `config.js`, set `libraryName` and `whatsappNumber`: the country code and number, digits only (for India, `919876543210`). Also change `<title>` and `og:title` in `index.html`, because WhatsApp link previews read those.
2. **GitHub Pages.** In the repository go to **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`. The site appears at `https://<owner>.github.io/<repo>/`.
3. **Librarian access.** Open `…/admin.html` (the **Librarian page** link in the footer) and follow the two steps on screen:
   - Create a *fine-grained* GitHub token with **Only select repositories** set to this repository and **Contents: Read and write**. The page's button opens GitHub's form already partly filled in.
   - Paste the token. The browser remembers it, so it's needed once per device.

   Anyone without a token can open the librarian page but can't change anything. When a token expires, the page asks for a new one.
4. **Sample books.** The shelf starts with ten sample books. Remove them from the librarian page (**Remove**, then confirm), or keep the ones you own.

## Running it on your computer

The pages use JavaScript modules, which browsers won't load from `file://`, so serve the folder:

```
python -m http.server 8080
```

Then open <http://localhost:8080>. On `localhost` the librarian page needs `github.owner` and `github.repo` filled in `config.js`, because it can't read them from a GitHub Pages address.

## Notes

- **Token safety.** The token is kept in the browser's local storage for the `<owner>.github.io` address. Only connect devices the librarian controls, and use **Disconnect this device** on any shared computer. A fine-grained token limited to this one repository can't touch anything else on the account.
- **Editing by hand.** `data/books.json` can also be edited directly on GitHub. Each book is `{ "id", "title", "description", "image", "addedAt" }`, and `image` is a path under `images/books/` or `null`. The librarian page keeps any extra fields you add.
- **If you outgrow this setup** (thousands of photos, several librarians without GitHub accounts, borrowing records): move photos to Cloudinary's free tier and the list to Supabase or Firebase. The pages would only need a different `github.js`.
