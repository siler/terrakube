// Tests for the paths emitter, plus a check that the committed apiPaths.ts matches API_SCHEMA.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { generatePaths, type SchemaType } from "../lib/emitPaths.mts";
import { PATHS_FILE, RESOURCES_FILE } from "../lib/paths.mts";
import { loadSchema, renderPaths } from "../lib/writePaths.mts";

const schema: Record<string, SchemaType> = {
  widget: {
    root: true,
    attributes: ["name"],
    relationships: {
      parts: { type: "part", many: true, required: false },
      owner: { type: "federated_claim", many: false, required: true },
      maker: { type: "part", many: false, required: false },
    },
  },
  part: { root: false, attributes: ["size"], relationships: {} },
  federated_claim: { root: false, attributes: [], relationships: {} },
};

test("picks the path builder from cardinality and requiredness", () => {
  const source = generatePaths(schema);
  assert.match(source, /parts: toMany\(partNode, `\$\{path\}\/parts`, missing\),/);
  assert.match(source, /owner: requiredOne\(federatedClaimNode, `\$\{path\}\/owner`, missing\),/);
  assert.match(source, /maker: optionalOne\(partNode, `\$\{path\}\/maker`, missing\),/);
});

test("exposes only root types on api, and every type on fields", () => {
  const source = generatePaths(schema);
  const api = source.slice(source.indexOf("export const api"), source.indexOf("export const fields"));
  assert.match(api, /widget: toMany\(widgetNode, "widget"\)/);
  assert.doesNotMatch(api, /part:/);
  assert.match(source, /part: fragmentBuilder\("part"\),/);
  assert.match(source, /federated_claim: fragmentBuilder\("federated_claim"\),/);
  assert.match(source, /widget: fragmentBuilder\("widget"\),/);
});

test("filters a relationship on its target's attributes and id, rooted at the owning type", () => {
  const source = generatePaths(schema);
  assert.match(
    source,
    /parts: \{ \.\.\.partAttributes\("widget", "parts\."\), id: comparisons\("widget", "parts\.id"\) \},/
  );
});

test("numeric comparisons follow their owning type, including a related id, and computed paths are omitted", () => {
  const source = generatePaths({
    ...schema,
    part: {
      ...schema.part,
      attributes: ["size", "displaySize"],
      metadata: { idType: "int32", formats: { size: "int64" }, computed: ["displaySize"] },
    },
  });
  assert.match(source, /size: comparisons\(root, `\$\{prefix\}size`, "int64"\)/);
  assert.match(source, /id: comparisons\("part", "id", "int32"\)/);
  assert.match(source, /id: comparisons\("widget", "parts\.id", "int32"\)/);
  assert.doesNotMatch(source, /displaySize/);
});

test("sorts types by code unit, not locale", () => {
  const source = generatePaths({
    alpha: { root: true, attributes: [], relationships: {} },
    Zulu: { root: true, attributes: [], relationships: {} },
  });
  assert.ok(source.indexOf("const ZuluNode") < source.indexOf("const alphaNode"));
  assert.ok(source.indexOf("  Zulu: fragmentBuilder") < source.indexOf("  alpha: fragmentBuilder"));
});

test("refuses type names whose identifiers collide", () => {
  assert.throws(
    () =>
      generatePaths({
        team_token: { root: true, attributes: [], relationships: {} },
        teamToken: { root: true, attributes: [], relationships: {} },
      }),
    /Types "teamToken" and "team_token" both become teamToken/
  );
});

test("refuses a type name with no identifier form", () => {
  assert.throws(
    () => generatePaths({ "2fa": { root: true, attributes: [], relationships: {} } }),
    /Type "2fa" has no valid identifier form/
  );
});

test("refuses a relationship whose target type is not in the schema", () => {
  assert.throws(
    () =>
      generatePaths({
        widget: {
          root: true,
          attributes: [],
          relationships: { owner: { type: "string", many: false, required: true } },
        },
      }),
    /Relationship widget\.owner targets "string", which is not in the schema/
  );
});

test("refuses __proto__ as a type, attribute or relationship name", () => {
  const empty: SchemaType = { root: true, attributes: [], relationships: {} };
  assert.throws(
    () => generatePaths(JSON.parse('{"__proto__": {"root": true, "attributes": [], "relationships": {}}}')),
    /Type "__proto__" cannot be a generated object key/
  );
  assert.throws(
    () => generatePaths({ widget: { ...empty, attributes: ["__proto__"] } }),
    /Attribute widget\.__proto__ cannot be a generated object key/
  );
  assert.throws(
    () =>
      generatePaths({
        widget: {
          ...empty,
          relationships: JSON.parse('{"__proto__": {"type": "widget", "many": true, "required": false}}'),
        },
      }),
    /Relationship widget\.__proto__ cannot be a generated object key/
  );
});

test("imports from the given locations", () => {
  const source = generatePaths(schema, { resources: "../generated/apiResources", api: "../../api" });
  assert.match(source, /import type \{ ApiTypeName \} from "\.\.\/generated\/apiResources";/);
  assert.match(source, /from "\.\.\/\.\.\/api\/rsqlFilter";/);
  assert.match(source, /from "\.\.\/\.\.\/api\/jsonApiReads";/);
  assert.match(source, /from "\.\.\/\.\.\/api\/fieldSelection";/);
});

test("the committed apiPaths.ts is what API_SCHEMA generates", async () => {
  const expected = await renderPaths(await loadSchema(RESOURCES_FILE));
  assert.equal(readFileSync(PATHS_FILE, "utf8"), expected, "run `yarn api-types:paths`");
});
