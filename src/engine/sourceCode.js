/**
 * The view of a file that lint rules read: its text, tokens, comments, places and scopes. It has the methods
 * eslint-plugin-vue's rules call on ESLint's SourceCode, with the same names.
 */

const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/g;

function readOptions(options) {
  if (typeof options === "number") {
    return { skip: options };
  }
  return typeof options === "function" ? { filter: options } : options ?? {};
}

/** Index of the first item that starts at or after the offset. */
function firstFrom(items, offset) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle].range[0] < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

export class SourceCode {
  // Not #private: some rules call these methods through a Proxy.
  _lineStarts = [0];

  static splitLines(text) {
    return text.split(LINE_BREAK);
  }

  constructor({ text, ast, parserServices = {}, scopeManager = null, visitorKeys = {} }) {
    this.text = text;
    this.ast = ast;
    this.parserServices = parserServices;
    this.scopeManager = scopeManager;
    this.visitorKeys = visitorKeys;
    this.hasBOM = false;
    this.lines = [];
    let start = 0;
    for (const match of text.matchAll(LINE_BREAK)) {
      this.lines.push(text.slice(start, match.index));
      start = match.index + match[0].length;
      this._lineStarts.push(start);
    }
    this.lines.push(text.slice(start));
    this._tokensAndComments = [...ast.tokens ?? [], ...ast.comments ?? []].sort((a, b) => a.range[0] - b.range[0]);
  }

  // Text and places

  getText(node, before = 0, after = 0) {
    return node ? this.text.slice(Math.max(node.range[0] - before, 0), node.range[1] + after) : this.text;
  }

  getLines() {
    return this.lines;
  }

  getLocFromIndex(index) {
    let low = 0;
    let high = this._lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this._lineStarts[middle] <= index) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { line: low + 1, column: index - this._lineStarts[low] };
  }

  getIndexFromLoc({ line, column }) {
    return this._lineStarts[line - 1] + column;
  }

  getNodeByRangeIndex(index) {
    let found = null;
    const visit = (node) => {
      if (node.range[0] <= index && index < node.range[1]) {
        found = node;
        this.childNodes(node).forEach(visit);
      }
    };
    visit(this.ast);
    return found;
  }

  childNodes(node) {
    const keys = this.visitorKeys[node.type] ?? Object.keys(node).filter((key) => !["parent", "loc", "range", "tokens", "comments"].includes(key));
    return keys.flatMap((key) => node[key] ?? []).filter((child) => typeof child?.type === "string");
  }

  // Tokens

  _items({ includeComments }) {
    return includeComments ? this._tokensAndComments : this.ast.tokens;
  }

  /** The tokens inside [start, end], in order or from the end. */
  _within(start, end, options, fromEnd = false) {
    const items = this._items(options);
    const from = firstFrom(items, start);
    let to = from;
    while (to < items.length && items[to].range[1] <= end) {
      to += 1;
    }
    const found = items.slice(from, to);
    return fromEnd ? found.reverse() : found;
  }

  _one(tokens, { filter, skip = 0 }) {
    let left = skip;
    for (const token of tokens) {
      if (!filter || filter(token)) {
        if (left === 0) {
          return token;
        }
        left -= 1;
      }
    }
    return null;
  }

  _many(tokens, options) {
    const { filter, count } = typeof options === "number" ? { count: options } : readOptions(options);
    const found = filter ? tokens.filter(filter) : tokens;
    return count ? found.slice(0, count) : found;
  }

  * _before(offset, options) {
    const items = this._items(options);
    for (let index = firstFrom(items, offset) - 1; index >= 0; index -= 1) {
      if (items[index].range[1] <= offset) {
        yield items[index];
      }
    }
  }

  * _after(offset, options) {
    const items = this._items(options);
    for (let index = firstFrom(items, offset); index < items.length; index += 1) {
      yield items[index];
    }
  }

  getTokenBefore(node, options) {
    const read = readOptions(options);
    return this._one(this._before(node.range[0], read), read);
  }

  getTokenAfter(node, options) {
    const read = readOptions(options);
    return this._one(this._after(node.range[1], read), read);
  }

  getFirstToken(node, options) {
    const read = readOptions(options);
    return this._one(this._within(...node.range, read), read);
  }

  getLastToken(node, options) {
    const read = readOptions(options);
    return this._one(this._within(...node.range, read, true), read);
  }

  getFirstTokenBetween(left, right, options) {
    const read = readOptions(options);
    return this._one(this._within(left.range[1], right.range[0], read), read);
  }

  getLastTokenBetween(left, right, options) {
    const read = readOptions(options);
    return this._one(this._within(left.range[1], right.range[0], read, true), read);
  }

  getTokensBefore(node, options) {
    return this._many([...this._before(node.range[0], readOptions(options))], options).reverse();
  }

  getTokensAfter(node, options) {
    return this._many([...this._after(node.range[1], readOptions(options))], options);
  }

  getFirstTokens(node, options) {
    return this._many(this._within(...node.range, readOptions(options)), options);
  }

  getLastTokens(node, options) {
    return this._many(this._within(...node.range, readOptions(options), true), options).reverse();
  }

  getTokensBetween(left, right, options) {
    return typeof options === "number" ?
      this._within(left.range[1], right.range[0], {}) :
      this._many(this._within(left.range[1], right.range[0], readOptions(options)), options);
  }

  getFirstTokensBetween(left, right, options) {
    return this._many(this._within(left.range[1], right.range[0], readOptions(options)), options);
  }

  getTokens(node, before, after) {
    if (typeof before === "number" || typeof after === "number") {
      const items = this.ast.tokens;
      const from = firstFrom(items, node.range[0]);
      const inside = this._within(...node.range, {});
      return items.slice(Math.max(from - (before ?? 0), 0), from + inside.length + (after ?? 0));
    }
    return this._many(this._within(...node.range, readOptions(before)), before);
  }

  getTokenByRangeStart(offset, options) {
    const items = this._items(readOptions(options));
    const item = items[firstFrom(items, offset)];
    return item?.range[0] === offset ? item : null;
  }

  // Comments

  getAllComments() {
    return this.ast.comments;
  }

  _commentsNextTo(tokens) {
    const found = [];
    for (const token of tokens) {
      if (!["Line", "Block", "Shebang"].includes(token.type)) {
        break;
      }
      found.push(token);
    }
    return found;
  }

  getCommentsBefore(node) {
    return this._commentsNextTo(this._before(node.range[0], { includeComments: true })).reverse();
  }

  getCommentsAfter(node) {
    return this._commentsNextTo(this._after(node.range[1], { includeComments: true }));
  }

  getCommentsInside(node) {
    return this.ast.comments.filter(({ range }) => range[0] >= node.range[0] && range[1] <= node.range[1]);
  }

  commentsExistBetween(left, right) {
    return this.ast.comments.some(({ range }) => range[0] >= left.range[1] && range[1] <= right.range[0]);
  }

  isSpaceBetween(first, second) {
    const [left, right] = first.range[0] <= second.range[0] ? [first, second] : [second, first];
    const tokens = [left, ...this._within(left.range[1], right.range[0], { includeComments: true }), right];
    return tokens.some((token, index) => index > 0 && /\s/.test(this.text.slice(tokens[index - 1].range[1], token.range[0])));
  }

  // Scopes

  getAncestors(node) {
    const ancestors = [];
    for (let { parent } = node; parent; { parent } = parent) {
      ancestors.unshift(parent);
    }
    return ancestors;
  }

  getScope(node) {
    const inner = node.type !== "Program";
    for (let current = node; current; current = current.parent) {
      const scope = this.scopeManager.acquire(current, inner);
      if (scope) {
        return scope.type === "function-expression-name" ? scope.childScopes[0] : scope;
      }
    }
    return this.scopeManager.scopes[0];
  }

  getDeclaredVariables(node) {
    return this.scopeManager.getDeclaredVariables(node);
  }

  isGlobalReference(node) {
    const [globalScope] = this.scopeManager.scopes;
    return globalScope.through.some(({ identifier }) => identifier === node) ||
      globalScope.set.get(node.name)?.references.some(({ identifier }) => identifier === node) === true;
  }

  markVariableAsUsed(name, node = this.ast) {
    for (let scope = this.getScope(node); scope; scope = scope.upper) {
      const variable = scope.set.get(name);
      if (variable) {
        variable.eslintUsed = true;
        return true;
      }
    }
    return false;
  }
}
