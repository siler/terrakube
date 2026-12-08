// Writes apiPaths.ts from the API_SCHEMA in a generated apiResources.ts.
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import * as prettier from "prettier";
import { generatePaths, type FieldMetadata, type PathsImports, type SchemaType } from "./emitPaths.mts";
import { API_DIR, importSpecifier, PATHS_FILE } from "./paths.mts";

/** Join the freshly generated schema with its field metadata before rendering the filter paths. */
export const loadSchema = async (resources: string): Promise<Readonly<Record<string, SchemaType>>> => {
  const { API_SCHEMA, API_FIELD_METADATA } = (await import(pathToFileURL(resources).href)) as {
    readonly API_SCHEMA: Readonly<Record<string, SchemaType>>;
    readonly API_FIELD_METADATA: Readonly<Record<string, FieldMetadata>>;
  };
  return Object.fromEntries(
    Object.entries(API_SCHEMA).map(([name, type]) => [name, { ...type, metadata: API_FIELD_METADATA[name] }])
  );
};

/** apiPaths.ts for `schema`, formatted as the committed file is; `imports` defaults to the committed file's. */
export const renderPaths = async (
  schema: Readonly<Record<string, SchemaType>>,
  imports?: PathsImports
): Promise<string> => {
  // Formatting resolves against the committed path, so writing elsewhere cannot silently drop the repo's Prettier config.
  const options = (await prettier.resolveConfig(PATHS_FILE)) ?? {};
  return prettier.format(generatePaths(schema, imports), { ...options, filepath: PATHS_FILE });
};

/** Renders `out` from the apiResources.ts at `resources`, importing the query layer and `resources` relative to `out`. */
export const writePaths = async (resources: string, out: string): Promise<void> => {
  const imports = {
    resources: importSpecifier(dirname(out), resources),
    api: importSpecifier(dirname(out), API_DIR),
  };
  writeFileSync(out, await renderPaths(await loadSchema(resources), imports));
  console.error(`wrote ${out}`);
};
