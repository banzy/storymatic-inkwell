import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type CaseInput = {
  materials: string[];
  readerMaterials?: string[];
  variantMaterials?: string[];
  request: string;
};
type Expectation = {
  method: string;
  observations: string[];
  sourceQuotes: string[];
  prohibitedReaderTerms?: string[];
};
const fixture = (path: string) =>
  readFileSync(new URL(`./fixtures/storymatic/${path}`, import.meta.url), "utf8");

test("reference scenarios have separated inputs, expectations and exact source anchors", () => {
  const inputs = JSON.parse(fixture("inputs/cases.json")) as Record<string, CaseInput>;
  const expectations = JSON.parse(fixture("expectations/cases.json")) as Record<
    string,
    Expectation
  >;
  const ids = Array.from({ length: 16 }, (_, index) => `E${String(index + 1).padStart(2, "0")}`);
  assert.deepEqual(Object.keys(inputs).sort(), ids);
  assert.deepEqual(Object.keys(expectations).sort(), ids);

  for (const id of ids) {
    const input = inputs[id]!;
    const expected = expectations[id]!;
    assert.ok(input.request.trim(), `${id} needs a task`);
    assert.ok(expected.observations.length, `${id} needs observable results`);
    assert.match(expected.method, /^(deterministic|model|human)(\+(deterministic|model|human))*$/);
    const sources = [...input.materials, ...(input.readerMaterials ?? [])]
      .map((name) => fixture(`inputs/${name}`))
      .join("\n");
    for (const name of input.variantMaterials ?? []) fixture(`inputs/${name}`);
    for (const quote of expected.sourceQuotes)
      assert.ok(sources.includes(quote), `${id} source quote is absent: ${quote}`);
    if (input.readerMaterials) {
      const reader = input.readerMaterials.map((name) => fixture(`inputs/${name}`)).join("\n");
      for (const term of expected.prohibitedReaderTerms ?? [])
        assert.ok(!reader.includes(term), `${id} reader input leaked ${term}`);
    }
  }
  assert.ok(fixture("inputs/long.md").length > 30000);
});
