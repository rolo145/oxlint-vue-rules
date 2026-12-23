import { esquery } from "../vendor/vue.js";
import { emitPaths } from "./returns.js";

/** Calls rules while a syntax tree is walked. A rule names the nodes it wants with a selector, `:exit` for the way back. */

const parsed = new Map();

/** Node types a selector can match, or null when it can match any. */
function typesOf(selector) {
  switch (selector.type) {
    case "identifier":
      return [selector.value];
    case "matches": {
      const types = selector.selectors.map(typesOf);
      return types.includes(null) ? null : types.flat();
    }
    case "compound": {
      const types = selector.selectors.map(typesOf).filter(Boolean);
      return types.length ? types.reduce((left, right) => left.filter((type) => right.includes(type))) : null;
    }
    case "child":
    case "descendant":
    case "sibling":
    case "adjacent":
      return typesOf(selector.right);
    default:
      return null;
  }
}

function countParts(selector) {
  const own = { attributes: 0, identifiers: 0 };
  const add = ({ attributes, identifiers }) => {
    own.attributes += attributes;
    own.identifiers += identifiers;
  };
  if (["child", "descendant", "sibling", "adjacent"].includes(selector.type)) {
    add(countParts(selector.left));
    add(countParts(selector.right));
  } else if (["compound", "not", "matches"].includes(selector.type)) {
    selector.selectors.map(countParts).forEach(add);
  } else if (["attribute", "field", "nth-child", "nth-last-child"].includes(selector.type)) {
    own.attributes += 1;
  } else if (selector.type === "identifier") {
    own.identifiers += 1;
  }
  return own;
}

function parseSelector(raw) {
  if (!parsed.has(raw)) {
    const exit = raw.endsWith(":exit");
    const text = exit ? raw.slice(0, -":exit".length) : raw;
    const simple = /^[a-z]+$/i.test(text);
    const selector = simple ? { type: "identifier", value: text } : esquery.parse(text);
    parsed.set(raw, { raw, exit, simple, selector, types: typesOf(selector), ...countParts(selector) });
  }
  return parsed.get(raw);
}

/** Less specific selectors are called first, then in the order of the alphabet. */
function bySpecificity(a, b) {
  return a.attributes - b.attributes || a.identifiers - b.identifiers || (a.raw < b.raw ? -1 : a.raw > b.raw ? 1 : 0);
}

export class Listeners {
  #enter = new Map();
  #exit = new Map();
  #paths = new Map();
  #options;

  constructor(visitorKeys) {
    this.#options = { visitorKeys, fallback: Object.keys };
  }

  add(raw, call) {
    if (raw.startsWith("onCodePath")) {
      this.#paths.set(raw, [...this.#paths.get(raw) ?? [], call]);
      return;
    }
    const listener = { ...parseSelector(raw), call };
    const phase = listener.exit ? this.#exit : this.#enter;
    for (const type of listener.types ?? ["*"]) {
      phase.set(type, [...phase.get(type) ?? [], listener]);
    }
  }

  #emit(phase, node, ancestors) {
    const listeners = [...phase.get(node.type) ?? [], ...phase.get("*") ?? []];
    if (listeners.length > 1) {
      listeners.sort(bySpecificity);
    }
    for (const { simple, selector, call } of listeners) {
      if (simple || esquery.matches(node, selector, ancestors, this.#options)) {
        call(node);
      }
    }
  }

  /** Walks the tree. Parents have to be set already. */
  walk(root, childNodes) {
    const ancestors = [];
    const callPaths = (event, ...args) => this.#paths.get(event)?.forEach((call) => call(...args));
    const emitPathsOf = this.#paths.size ? (node, phase) => emitPaths(node, phase, callPaths) : () => {};
    const visit = (node) => {
      emitPathsOf(node, "enter");
      this.#emit(this.#enter, node, ancestors);
      ancestors.unshift(node);
      childNodes(node).forEach(visit);
      ancestors.shift();
      this.#emit(this.#exit, node, ancestors);
      emitPathsOf(node, "exit");
    };
    visit(root);
  }
}
