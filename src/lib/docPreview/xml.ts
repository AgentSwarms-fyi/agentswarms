// A small XML reader for the parts of an Office file a preview needs.
//
// Office files are zips of XML. The browser's DOMParser would read them, but
// the tests run under Node, where there is none, and the preview needs very
// little: elements, their attributes, and the text inside them. This reads
// exactly that, in one pass. It never fetches anything and expands only the
// five predefined entities and character references, so a file cannot make
// it load or grow anything (no DOCTYPE is honoured).

export type XNode = {
  /** The element's name without its namespace prefix ("sp", not "p:sp"). */
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
  /** The text directly inside the element, entities decoded. */
  text: string;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return ENTITIES[e] ?? m;
  });
}

function localName(qname: string): string {
  const i = qname.indexOf(":");
  return i === -1 ? qname : qname.slice(i + 1);
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** Parse an XML document into its root element; throws on text that is not XML at all. */
export function parseXml(xml: string): XNode {
  const root: XNode = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XNode[] = [root];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) {
      stack[stack.length - 1].text += decodeEntities(xml.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].text += decodeEntities(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      stack[stack.length - 1].text += xml.slice(lt + 9, end === -1 ? n : end);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
      const end = xml.indexOf(">", lt);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const gt = xml.indexOf(">", lt);
    if (gt === -1) break;
    if (xml[lt + 1] === "/") {
      if (stack.length > 1) stack.pop();
      i = gt + 1;
      continue;
    }
    const selfClosing = xml[gt - 1] === "/";
    const inner = xml.slice(lt + 1, selfClosing ? gt - 1 : gt);
    const sp = inner.search(/\s/);
    const qname = sp === -1 ? inner : inner.slice(0, sp);
    const attrs: Record<string, string> = {};
    if (sp !== -1) {
      ATTR.lastIndex = 0;
      const rest = inner.slice(sp);
      let m: RegExpExecArray | null;
      while ((m = ATTR.exec(rest)) !== null) {
        const value = decodeEntities(m[3] ?? m[4] ?? "");
        // Both names: "r:id" and "id" can sit on one element (<p:sldId>), so
        // the prefixed name is always kept and the bare one only when free.
        attrs[m[1]] = value;
        const local = localName(m[1]);
        if (!(local in attrs)) attrs[local] = value;
      }
    }
    const el: XNode = { name: localName(qname), attrs, children: [], text: "" };
    stack[stack.length - 1].children.push(el);
    if (!selfClosing) stack.push(el);
    i = gt + 1;
  }
  const top = root.children[0];
  if (!top) throw new Error("Not an XML document");
  return top;
}

/** The first child with this name, or undefined. */
export function child(node: XNode | undefined, name: string): XNode | undefined {
  return node?.children.find((c) => c.name === name);
}

/** Every child with this name. */
export function childrenNamed(node: XNode | undefined, name: string): XNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/** The node at a path of child names, or undefined. */
export function path(node: XNode | undefined, ...names: string[]): XNode | undefined {
  let n = node;
  for (const name of names) n = child(n, name);
  return n;
}

/** Every descendant with this name, depth first. */
export function descendants(node: XNode | undefined, name: string, out: XNode[] = []): XNode[] {
  if (!node) return out;
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}

/** All text inside a node, in order. */
export function textContent(node: XNode | undefined): string {
  if (!node) return "";
  return node.text + node.children.map(textContent).join("");
}
