// A Word report's HTML (mammoth's), made safe to put in the page.
//
// mammoth writes a small set of elements from the document's own text and
// escapes that text, but a link's target and a picture's source come from the
// file, and a document can carry a javascript: link. So only plain structure,
// text and embedded pictures stay, and a link keeps only a web, mail or
// in-page target.
const ALLOWED = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "sub",
  "sup",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "caption",
  "a",
  "img",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "span",
  "div",
  "figure",
  "figcaption",
]);
/** Removed with everything inside them. */
const DROP = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "svg",
  "math",
  "link",
  "meta",
  "base",
  "form",
  "template",
  "noscript",
]);
const ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "id", "name"]),
  img: new Set(["src", "alt"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan"]),
};

export function safeHref(v: string): boolean {
  return /^(https?:|mailto:|#)/i.test(v.trim());
}

export function safeImgSrc(v: string): boolean {
  return /^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i.test(v.trim());
}

function clean(el: Element) {
  for (const node of [...el.children]) {
    const tag = node.tagName.toLowerCase();
    if (DROP.has(tag)) {
      node.remove();
      continue;
    }
    // Its contents first, so whatever an unwrapped element leaves behind is
    // already clean.
    clean(node);
    if (!ALLOWED.has(tag)) {
      node.replaceWith(...node.childNodes);
      continue;
    }
    const keep = ATTRS[tag] ?? new Set<string>();
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const ok =
        keep.has(name) &&
        (name !== "href" || safeHref(attr.value)) &&
        (name !== "src" || safeImgSrc(attr.value));
      if (!ok) node.removeAttribute(attr.name);
    }
    const href = tag === "a" ? node.getAttribute("href") : null;
    if (href && !href.startsWith("#")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  }
}

/** Keep structure, text, safe links and embedded pictures; drop everything else. */
export function sanitizeDocHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  clean(doc.body);
  return doc.body.innerHTML;
}
