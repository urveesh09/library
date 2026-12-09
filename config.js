// Library settings. This is the only file you need to edit to set the library up.
// (For WhatsApp link previews, also change the <title> and og:title in index.html.)

export default {
  // Shown in the header, the browser tab and the WhatsApp message.
  libraryName: "Community Library",

  // The librarian's WhatsApp number: country code, then the number, digits only.
  // Example for an Indian number 98765 43210 -> "919876543210".
  // While this is empty, the Borrow button explains that borrowing isn't open yet.
  whatsappNumber: "",

  // The GitHub repository that stores the books (data/books.json and images/books/).
  // Leave owner and repo empty to detect them from the GitHub Pages address
  // (https://<owner>.github.io/<repo>/).
  github: {
    owner: "urveesh09",
    repo: "library",
    branch: "main",
  },
};
