import assert from "node:assert/strict";

// The independent analyzer rejects duplicate object keys, nonfinite JSON
// numbers and excessive depth. Native receipt admission must reject the same
// records instead of letting JSON.parse silently overwrite earlier evidence.
export function strictNativeJson(text) {
  assert(typeof text === "string" && Buffer.byteLength(text, "utf8") <= 10 * 1024 * 1024,
    "Native JSON exceeds byte limit");
  const stack = [];
  // Match full quoted strings before punctuation so keys and delimiters inside
  // string values cannot be mistaken for structure. JSON.parse still validates
  // all syntax, escapes and number grammar.
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]/g;
  for (const token of text.matchAll(tokens)) {
    const value = token[0];
    if (value === "{" || value === "[") {
      stack.push(value === "{" ? new Set() : null);
      assert(stack.length <= 128, "Native JSON exceeds nesting limit");
    } else if (value === "}" || value === "]") {
      stack.pop();
    } else if (value.startsWith('"') && /^\s*:/.test(text.slice(token.index + value.length))) {
      const keys = stack.at(-1);
      assert(keys instanceof Set, "Invalid native JSON object");
      const key = JSON.parse(value);
      assert(!keys.has(key), "Duplicate native JSON key");
      keys.add(key);
    }
  }
  return JSON.parse(text, (_key, value) => {
    assert(typeof value !== "number" || Number.isFinite(value), "Nonfinite native JSON number");
    return value;
  });
}
