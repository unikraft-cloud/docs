// The server adds this script and the Pagefind component UI to each Holocron
// page. The modal sits outside the React tree, so a client navigation keeps it.

// The UI finds the index next to its own script only when it loads as a
// classic script. As a module, it looks in /pagefind/ unless told otherwise.
const config = document.createElement("pagefind-config");
config.setAttribute("bundle-path", "/docs/pagefind/");
const modal = document.createElement("pagefind-modal");
modal.setAttribute("reset-on-close", "");
document.body.append(config, modal);

const open = () =>
  customElements.whenDefined("pagefind-modal").then(() => modal.open());

document.addEventListener("keydown", (event) => {
  const shortcut =
    event.key.toLowerCase() === "k" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey;
  if (!shortcut) return;
  event.preventDefault();
  open();
});

// The navbar Search link points to #search. The capture phase runs before
// the Holocron router sees the click.
document.addEventListener(
  "click",
  (event) => {
    const link =
      event.target instanceof Element && event.target.closest('a[href$="#search"]');
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    open();
  },
  true,
);
