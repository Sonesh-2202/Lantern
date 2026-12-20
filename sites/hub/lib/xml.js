// xml.js: a small, strict, dependency-free XML reader for CAP, RSS and Atom.
//
// It runs unchanged in browsers, Node and Vercel Functions (no DOMParser needed).
// It never throws: parseXml returns {ok: false, error} on bad input.
// DOCTYPE is refused, so no entity expansion can happen. Namespace prefixes are
// stripped from element and attribute names ("cap:alert" becomes "alert").

/**
 * @typedef {object} XmlNode
 * @property {string} name   Local name, without namespace prefix.
 * @property {string} qname  Name as written.
 * @property {Record<string, string>} attrs  Attributes by local name.
 * @property {XmlNode[]} children
 * @property {string} text   Concatenated text of direct text and CDATA children.
 */

/**
 * @typedef {object} XmlLimits
 * @property {number} [maxChars]  Largest input accepted (default 2,000,000).
 * @property {number} [maxDepth]  Deepest nesting accepted (default 64).
 * @property {number} [maxNodes]  Most elements accepted (default 50,000).
 */

const NAMED_ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/**
 * Decode the five XML entities and numeric character references.
 * Unknown entities are kept as written.
 * @param {string} s
 * @returns {string}
 */
export function decodeEntities(s) {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g, (whole, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "";
      return String.fromCodePoint(code);
    }
    const named = /** @type {Record<string, string>} */ (NAMED_ENTITIES)[body];
    return named === undefined ? whole : named;
  });
}

/** @param {string} qname */
function localName(qname) {
  const i = qname.indexOf(":");
  return i >= 0 ? qname.slice(i + 1) : qname;
}

/**
 * Parse attributes from the inside of a start tag.
 * @param {string} src
 * @returns {Record<string, string> | null} null when malformed.
 */
function parseAttrs(src) {
  /** @type {Record<string, string>} */
  const attrs = Object.create(null);
  const re = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;
  let i = 0;
  let sawFirst = false;
  while (i < src.length) {
    let ws = 0;
    while (i < src.length && /\s/.test(src[i])) { i++; ws++; }
    if (i >= src.length) break;
    if (sawFirst && ws === 0) return null;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) return null;
    const rawName = m[1];
    const isPrefixed = rawName.includes(":");
    const key = localName(rawName);
    // Do not let a namespace-prefixed attribute (e.g. x:href) overwrite an unprefixed one.
    if (key !== "__proto__" && !(isPrefixed && Object.hasOwn(attrs, key))) {
      attrs[key] = decodeEntities(m[3] ?? m[4] ?? "");
    }
    sawFirst = true;
    i = re.lastIndex;
  }
  return attrs;
}

/**
 * Find the closing '>' of a tag, ignoring '>' inside quoted attribute values.
 * @param {string} src
 * @param {number} from
 */
function findTagEnd(src, from) {
  let quote = "";
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

/**
 * Parse an XML document.
 * @param {unknown} input
 * @param {XmlLimits} [limits]
 * @returns {{ok: true, root: XmlNode} | {ok: false, error: string}}
 */
export function parseXml(input, limits = {}) {
  const maxChars = limits.maxChars ?? 2_000_000;
  const maxDepth = limits.maxDepth ?? 64;
  const maxNodes = limits.maxNodes ?? 50_000;
  if (typeof input !== "string") return { ok: false, error: "input is not text" };
  if (input.length > maxChars) return { ok: false, error: `input is larger than ${maxChars} characters` };
  const src = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;

  /** @type {XmlNode[]} */
  const stack = [];
  /** @type {XmlNode | null} */
  let root = null;
  let nodes = 0;
  let i = 0;

  /** @param {string} t */
  const addText = (t) => {
    const top = stack[stack.length - 1];
    if (top) top.text += t;
    else if (t.trim()) return false;
    return true;
  };

  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      if (!addText(decodeEntities(src.slice(i)))) return { ok: false, error: "text outside the root element" };
      break;
    }
    if (lt > i && !addText(decodeEntities(src.slice(i, lt)))) return { ok: false, error: "text outside the root element" };

    if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt + 2);
      if (end < 0) return { ok: false, error: "unterminated processing instruction" };
      i = end + 2;
      continue;
    }
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      if (end < 0) return { ok: false, error: "unterminated comment" };
      i = end + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      if (end < 0) return { ok: false, error: "unterminated CDATA section" };
      if (!addText(src.slice(lt + 9, end))) return { ok: false, error: "CDATA outside the root element" };
      i = end + 3;
      continue;
    }
    if (src.startsWith("<!", lt)) return { ok: false, error: "DOCTYPE and other declarations are not allowed" };

    const gt = findTagEnd(src, lt + 1);
    if (gt < 0) return { ok: false, error: "unterminated tag" };
    const inner = src.slice(lt + 1, gt);

    if (inner[0] === "/") {
      const qname = inner.slice(1).trim();
      const top = stack.pop();
      if (!top || top.qname !== qname) return { ok: false, error: `mismatched closing tag </${qname}>` };
      i = gt + 1;
      continue;
    }

    const selfClosing = inner.endsWith("/");
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const nameMatch = /^([A-Za-z_][\w.:-]*)/.exec(body);
    if (!nameMatch) return { ok: false, error: "malformed start tag" };
    const attrs = parseAttrs(body.slice(nameMatch[1].length));
    if (!attrs) return { ok: false, error: `malformed attributes in <${nameMatch[1]}>` };
    if (++nodes > maxNodes) return { ok: false, error: `more than ${maxNodes} elements` };

    /** @type {XmlNode} */
    const node = { name: localName(nameMatch[1]), qname: nameMatch[1], attrs, children: [], text: "" };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else if (root) return { ok: false, error: "more than one root element" };
    else root = node;
    if (!selfClosing) {
      stack.push(node);
      if (stack.length > maxDepth) return { ok: false, error: `nesting deeper than ${maxDepth}` };
    }
    i = gt + 1;
  }

  if (stack.length) return { ok: false, error: `unclosed element <${stack[stack.length - 1].qname}>` };
  if (!root) return { ok: false, error: "no root element" };
  return { ok: true, root };
}

/**
 * First direct child with this local name.
 * @param {XmlNode | null | undefined} node
 * @param {string} name
 * @returns {XmlNode | null}
 */
export function child(node, name) {
  if (!node) return null;
  for (const c of node.children) if (c.name === name) return c;
  return null;
}

/**
 * All direct children with this local name.
 * @param {XmlNode | null | undefined} node
 * @param {string} name
 * @returns {XmlNode[]}
 */
export function children(node, name) {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/**
 * Trimmed text of the first direct child with this name, or "".
 * @param {XmlNode | null | undefined} node
 * @param {string} name
 */
export function childText(node, name) {
  const c = child(node, name);
  return c ? c.text.trim() : "";
}
