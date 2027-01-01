/**
 * Which files `ignorePatterns` leaves out, decided the same way as in oxlint: patterns of .gitignore, the last one that
 * matches wins, and one that matches the file wins over one that matches its folder. Unlike git, and the `ignore`
 * package, oxlint so lets `!legacy/keep.vue` bring back a file from an ignored folder, and it reads `{a,b}`.
 */

const TOKEN = /(?<prefix>(?<![^{,])(?:\*\*\/)+)|(?<suffix>(?:\/\*\*)+$)|(?<middle>(?:\/\*\*)+\/)|\\(?<escaped>.)|(?<star>\*+)|(?<one>\?)|\[(?:(?<not>[!^])|(?![!^]))(?<set>\][^\]]*|[^\]]+)\]|(?<other>.)/gsu;

/** Stands before the brackets and commas of `{a,b}` until the whole glob is read. */
const MARK = "\0";
const ALTERNATIVES = /\0\((?<list>[^\0]*(?:\0,[^\0]*)*)\0\)/gu;

/** `{a,b}`, the inner ones first. oxlint leaves out an empty one: `{,a}` is only `a`. */
function withAlternatives(source) {
  const next = source.replaceAll(ALTERNATIVES, (...found) => {
    const filled = found.at(-1).list.split(`${MARK},`).filter(Boolean);
    return filled.length ? `(?:${filled.join("|")})` : "";
  });
  return next === source ? source : withAlternatives(next);
}

/** A glob as the source of a regular expression. Throws for one that cannot be read. */
function toSource(glob) {
  let depth = 0;
  return withAlternatives(glob.replace(TOKEN, (...found) => {
    const { prefix, suffix, middle, escaped, star, one, not, set, other } = found.at(-1);
    if (prefix || middle) {
      return middle ? "/(?:.*/)?" : "(?:.*/)?";
    }
    if (suffix) {
      return "/.*";
    }
    if (star || one) {
      return star ? "[^/]*" : "[^/]";
    }
    if (set !== undefined) {
      return `[${not ? "^" : ""}${set.replace(/[\\\]^[]/g, "\\$&")}]`;
    }
    if (other === "{") {
      depth += 1;
      return `${MARK}(`;
    }
    if (depth && other === "}") {
      depth -= 1;
      return `${MARK})`;
    }
    if (depth && other === ",") {
      return `${MARK},`;
    }
    // A bracket that was never closed or opened, or a backslash at the end.
    if ("[{}\\".includes(other)) {
      throw new SyntaxError(`Cannot read the pattern ${glob}`);
    }
    return RegExp.escape(escaped ?? other);
  }));
}

/** One line of a .gitignore, or null for an empty line, a comment and what oxlint cannot read either. */
function readPattern(line) {
  const text = line.endsWith("\\ ") ? line : line.trimEnd();
  if (!text || text.startsWith("#")) {
    return null;
  }
  const back = text.startsWith("!");
  const path = back ? text.slice(1) : text;
  const folderOnly = path.endsWith("/");
  const glob = path.slice(path.startsWith("/") ? 1 : 0, folderOnly ? -1 : undefined);
  try {
    // A pattern without a slash matches in every folder, and so does `/**`.
    const isPlaced = glob.includes("/") || (path.startsWith("/") && glob !== "**");
    const source = toSource(isPlaced ? glob : `**/${glob}`);
    return { back, folderOnly, regexp: new RegExp(`^(?:${source})$`, "su") };
  } catch {
    return null;
  }
}

/**
 * @param {string[]} lines the patterns
 * @returns {(path: string) => boolean} for a path relative to the config's folder, with forward slashes
 */
export function ignoredBy(lines) {
  const patterns = lines.map(readPattern).filter(Boolean).reverse();
  const find = (path, isFolder) => patterns.find(({ folderOnly, regexp }) => (isFolder || !folderOnly) && regexp.test(path));
  return (path) => {
    // The patterns say nothing about files outside the folder.
    if (/^(?:\.\.\/|\/|[a-z]:)/i.test(path)) {
      return false;
    }
    // The file first, then the folders it is in, from the nearest one to the config's own.
    let found = find(path, false);
    for (let folder = path; !found && folder;) {
      folder = folder.slice(0, Math.max(folder.lastIndexOf("/"), 0));
      found = find(folder, true);
    }
    return found ? !found.back : false;
  };
}
