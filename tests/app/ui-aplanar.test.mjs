import { test } from "node:test";
import assert from "node:assert/strict";
import { aplanar } from "../../app/js/ui.js";

test("aplanar: listas dentro de listas (flatMap olvidado) llegan sin anidar", () => {
  assert.deepEqual(aplanar(["a", [["b", "c"], ["d"]], null, [[["e"]]]]), ["a", "b", "c", "d", null, "e"]);
  assert.deepEqual(aplanar([]), []);
});
