// CSS hot reloading is implemented a bit weirdly. A lot of opinions on how CSS
// is managed is put in the hands of the framework implementation, but it is
// assumed that some basic things always hold true:
//
// - SSR injects <link> elements with the URLs that Bun provided
// - CSR will remove or append new <link> elements
// - These link elements are in <head>, unless the page came with one outside of it
// - The URL bar contains the current route reflected by the UI
//
// With this, production mode is fully implemented in the framework, and
// DevServer can hot-reload these files with some clever observation.
//
// The approach is to attach CSSStyleSheet objects to the page, which
// the runtime can update at will. Then, a MutationObserver is used to
// allow the framework to change the <link> tags as a part of its own
// client-side navigation.

const cssStore = new Map<string, CSS>();
/** The page can disable a sheet too, which then stays off. */
const disabledByBun = new WeakSet<StyleSheet>();

interface CSS {
  /** Takes the place of `links` from the first edit on. */
  sheet: CSSStyleSheet | null;
  links: HTMLLinkElement[];
  active: boolean;
}

function validateCssId(id: string) {
  if (!/^[a-f0-9]{16}$/.test(id)) {
    throw new Error(`Invalid CSS id: ${id}`);
  }
}

function getOrPutCss(id: string) {
  let css = cssStore.get(id);
  if (!css) cssStore.set(id, (css = { sheet: null, links: [], active: true }));
  return css;
}

function setActive(css: CSS, active: boolean) {
  css.active = active;
  if (css.sheet) css.sheet.disabled = !active;
  for (const { sheet } of css.links) {
    if (!sheet) continue;
    if (active && !css.sheet) {
      if (disabledByBun.delete(sheet)) sheet.disabled = false;
    } else if (!sheet.disabled) {
      sheet.disabled = true;
      disabledByBun.add(sheet);
    }
  }
}

function idOfLink(link: HTMLLinkElement) {
  return link.href.match(/^\w+:\/\/[^/]*\/_bun\/asset\/([a-f0-9]{16})/)?.[1];
}

/** A link has no sheet to disable until then. */
function onLinkLoad(this: HTMLLinkElement) {
  const css = cssStore.get(idOfLink(this)!);
  if (css) setActive(css, css.active);
}

// This allows frameworks to add, remove and disable link tags. Removing a link
// tag that Bun had reloaded needs to disable the wrapped sheet. The wrapper is
// kept around in case the framework re-adds the link tag.
function findLinks() {
  const found = new Map<CSS, HTMLLinkElement[]>();
  for (const link of document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]:not([disabled])")) {
    const id = idOfLink(link);
    if (!id) continue;
    const css = getOrPutCss(id);
    found.set(css, [...(found.get(css) ?? []), link]);
    link.addEventListener("load", onLinkLoad);
  }
  for (const css of cssStore.values()) {
    const previous = css.links;
    const links = (css.links = found.get(css) ?? []);
    if (links.some(link => !previous.includes(link))) setActive(css, true);
    else if (links.length === 0 && previous.length > 0) setActive(css, false);
  }
}

findLinks();
// They are in <body> if the page has no </head>, or if the parser ended <head> early.
const isEveryLinkInHead = [...cssStore.values()].every(css => css.links.every(link => document.head.contains(link)));
// A mutation observer detects when the framework does client-side routing.
new MutationObserver(findLinks).observe(isEveryLinkInHead ? document.head : document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["disabled", "rel", "href"],
});

export function editCssArray(array: string[], others: string[]) {
  for (const id of array) {
    if (IS_BUN_DEVELOPMENT) validateCssId(id);
    // A new one will be populated shortly by a call to `editCssContent`
    const css = getOrPutCss(id);
    if (!css.active) setActive(css, true);
  }
  for (const id of others) {
    const css = cssStore.get(id);
    if (css) setActive(css, false);
  }
}

/** For a stylesheet that did not change. A page that has it keeps it at its place in the cascade. */
export function offerCssContent(id: string, content: string) {
  const css = cssStore.get(id);
  if (css && !css.sheet && css.links.length === 0) editCssContent(id, content);
}

export function editCssContent(id: string, newContent: string) {
  const css = cssStore.get(id);
  if (!css) return;
  if (!css.sheet) document.adoptedStyleSheets.push((css.sheet = new CSSStyleSheet()));
  css.sheet.replace(newContent);
  setActive(css, css.active);
}
