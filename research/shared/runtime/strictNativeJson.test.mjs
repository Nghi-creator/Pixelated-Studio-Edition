import test from "node:test";
import assert from "node:assert/strict";
import { strictNativeJson } from "./strictNativeJson.mjs";

test("strict native JSON accepts nested objects, distinct scopes and delimiters in string values", () => {
  const text = JSON.stringify({
    key: "quoted \"key\": {}[]", nested: [{key: 5}, {key: 7}],
    "__proto__": null, extra: {constructor: "ordinary data"},
  });
  assert.deepEqual(strictNativeJson(text), JSON.parse(text));
  assert.ok(strictNativeJson("[".repeat(128) + "0" + "]".repeat(128)));
});

test("strict native JSON rejects duplicates including escape-equivalent keys", () => {
  for (const text of [
    '{"a":1,"a":2}',
    '{"nested":[{"a":1,"\\u0061":2}]}',
    '{"__proto__":1,"__proto__":2}',
  ]) assert.throws(() => strictNativeJson(text), /Duplicate native JSON key/);
});

test("strict native JSON rejects overflow, excessive depth and invalid syntax", () => {
  for (const text of ["1e400", '{"a":-1e400}']) {
    assert.throws(() => strictNativeJson(text), /Nonfinite native JSON number/);
  }
  assert.throws(() => strictNativeJson("[".repeat(129) + "0" + "]".repeat(129)), /nesting limit/);
  for (const text of ['{"a":1,}', '{"a":NaN}', '{"a":undefined}', 'xxx', '"bad\\x"']) {
    assert.throws(() => strictNativeJson(text));
  }
});
