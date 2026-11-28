import { expect, test } from "vitest";
import { hashCall } from "./canonical.ts";

test("key order does not change the hash", () => {
  expect(hashCall("m", { a: 1, b: 2 }, {})).toBe(
    hashCall("m", { b: 2, a: 1 }, {}),
  );
});

test("nested key order does not change the hash", () => {
  expect(hashCall("m", { x: { a: 1, b: 2 } }, {})).toBe(
    hashCall("m", { x: { b: 2, a: 1 } }, {}),
  );
});

test("array order is significant", () => {
  expect(hashCall("m", { a: [1, 2] }, {})).not.toBe(
    hashCall("m", { a: [2, 1] }, {}),
  );
});

test("undefined fields are ignored", () => {
  expect(hashCall("m", { a: 1, b: undefined }, {})).toBe(
    hashCall("m", { a: 1 }, {}),
  );
});

test("opts change the hash", () => {
  expect(hashCall("m", { a: 1 }, { become: true })).not.toBe(
    hashCall("m", { a: 1 }, {}),
  );
});

test("id changes the hash", () => {
  expect(hashCall("a", { x: 1 }, {})).not.toBe(hashCall("b", { x: 1 }, {}));
});
