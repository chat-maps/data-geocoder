// SPDX-License-Identifier: MIT
import { test } from "node:test";
import assert from "node:assert/strict";
import { norm } from "../src/normalize.js";

// (chat-maps/website test/norm.test.mjs: the same.)
test("norm: Korean typed partway is the start of the whole (website #580)", () => {
  const starts = (whole, typed) => norm(whole).trim().startsWith(norm(typed).trim());
  for (const [whole, steps] of [["서울", ["ㅅ", "서", "성", "서우", "서울"]], ["부산", ["ㅂ", "부", "붓", "부사", "부산"]], ["닭갈비", ["다", "달", "닭", "닭가", "닭갈", "닭갈ㅂ", "닭갈비"]]]) {
    for (const t of steps) assert.ok(starts(whole, t), `${t} → ${whole}`);
  }
  assert.notEqual(norm("성"), norm("서"));
  assert.equal(norm("Café").trim(), "cafe");
  assert.notEqual(norm("バス"), norm("ハス"));
});
