// The pure paths emitter: the generated API_SCHEMA in, the typed `fields` and filter tables out. Each value
// is written out per type so tsc checks it against the mapped types the query layer declares.
import { byCodeUnit } from "./emitResources.mts";
import type { AttributeModel, TypeModel } from "./resourceModel.mts";

/** The field domains API_FIELD_METADATA adds to API_SCHEMA. */
export type FieldMetadata = {
  readonly idType: TypeModel["idType"];
  readonly formats: Readonly<Record<string, AttributeModel["format"]>>;
  readonly computed: readonly string[];
};

/** One relationship as API_SCHEMA declares it. */
export type SchemaRelationship = { readonly type: string; readonly many: boolean; readonly required: boolean };

/** One type as API_SCHEMA declares it. */
export type SchemaType = {
  readonly root: boolean;
  readonly attributes: readonly string[];
  readonly relationships: Readonly<Record<string, SchemaRelationship>>;
  readonly metadata?: FieldMetadata;
};

const camel = (typeName: string): string =>
  typeName.replace(/[^A-Za-z0-9]+(.)?/g, (_, next: string | undefined) => (next ?? "").toUpperCase());

/** Where the generated file imports from, relative to the file itself. */
export type PathsImports = { readonly resources: string; readonly api: string };

const COMMITTED_IMPORTS: PathsImports = { resources: "./apiResources", api: "../api" };

// An object literal's `__proto__` key sets the prototype instead of adding a property, so the entry would vanish.
const checkKey = (name: string, label: string): void => {
  if (name === "__proto__") {
    throw new Error(`${label} cannot be a generated object key`);
  }
};

// Every type's helpers are named from its camel-cased name, so two types sharing one would emit duplicate declarations;
// a relationship to a type outside the schema would call filters that are never declared.
const checkNames = (types: readonly (readonly [string, SchemaType])[]): void => {
  const names = new Set(types.map(([typeName]) => typeName));
  const seen = new Map<string, string>();
  types.forEach(([typeName, type]) => {
    checkKey(typeName, `Type ${JSON.stringify(typeName)}`);
    const name = camel(typeName);
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
      throw new Error(`Type ${JSON.stringify(typeName)} has no valid identifier form (got ${JSON.stringify(name)})`);
    }
    const other = seen.get(name);
    if (other !== undefined) {
      throw new Error(`Types ${JSON.stringify(other)} and ${JSON.stringify(typeName)} both become ${name}`);
    }
    seen.set(name, typeName);
    type.attributes.forEach((attribute) => checkKey(attribute, `Attribute ${typeName}.${attribute}`));
    Object.entries(type.relationships).forEach(([relationship, { type: target }]) => {
      checkKey(relationship, `Relationship ${typeName}.${relationship}`);
      if (!names.has(target)) {
        throw new Error(
          `Relationship ${typeName}.${relationship} targets ${JSON.stringify(target)}, which is not in the schema`
        );
      }
    });
  });
};

const attributesName = (typeName: string): string => `${camel(typeName)}Attributes`;

const key = (name: string): string => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name));

// Only numeric paths need domain checks at runtime; UUID search restrictions are checked by TypeScript.
const numericArgument = (format?: TypeModel["idType"]): string =>
  format === "int32" || format === "int64" || format === "decimal" ? `, ${JSON.stringify(format)}` : "";

const attributeFilters = (typeName: string, type: SchemaType): string => {
  const entries = type.attributes
    .filter((name) => !type.metadata?.computed.includes(name))
    .map(
      (name) =>
        `    ${key(name)}: comparisons(root, \`\${prefix}${name}\`${numericArgument(type.metadata?.formats[name])}),`
    );
  return [
    `function ${attributesName(typeName)}<R extends ApiTypeName>(root: R, prefix: string): AttributeFilters<R, ${JSON.stringify(typeName)}> {`,
    // A named object skips the excess-property check, so list and map attributes keep their (unused) comparisons.
    "  const paths = {",
    ...entries,
    "  };",
    "  return paths;",
    "}",
  ].join("\n");
};

const relationshipFilter = (typeName: string, name: string, target: string, targetType: SchemaType): string =>
  `    ${key(name)}: { ...${attributesName(target)}(${JSON.stringify(typeName)}, ${JSON.stringify(`${name}.`)}), id: comparisons(${JSON.stringify(typeName)}, ${JSON.stringify(`${name}.id`)}${numericArgument(targetType.metadata?.idType)}) },`;

const typeFilters = (typeName: string, type: SchemaType, schema: Readonly<Record<string, SchemaType>>): string => {
  const quoted = JSON.stringify(typeName);
  return [
    `  ${key(typeName)}: once(() => ({`,
    `    ...${attributesName(typeName)}(${quoted}, ""),`,
    `    id: comparisons(${quoted}, "id"${numericArgument(type.metadata?.idType)}),`,
    ...Object.entries(type.relationships).map(([name, rel]) =>
      relationshipFilter(typeName, name, rel.type, schema[rel.type])
    ),
    "  })),",
  ].join("\n");
};

/**
 * Renders apiPaths.ts (the typed `fields` and `filterFor`) from API_SCHEMA, unformatted, importing from
 * `imports`. Throws when a type name has no identifier form or two collide, a name is `__proto__`, or a relationship
 * targets a type the schema does not declare.
 */
export const generatePaths = (
  schema: Readonly<Record<string, SchemaType>>,
  imports: PathsImports = COMMITTED_IMPORTS
): string => {
  const types = Object.entries(schema).sort(([a], [b]) => byCodeUnit(a, b));
  checkNames(types);
  return [
    "// Generated by ui/scripts/api-types/generatePaths.mts from API_SCHEMA in apiResources.ts. Do not edit.",
    "",
    `import type { ApiTypeName } from "${imports.resources}";`,
    `import { comparisons, filterWith, once, type AttributeFilters, type FilterBuilder, type FilterPaths } from "${imports.api}/rsqlFilter";`,
    `import { fragmentBuilder, type Fields } from "${imports.api}/fieldSelection";`,
    "",
    ...types.map(([name, type]) => attributeFilters(name, type)),
    "",
    "const FILTERS: { readonly [N in ApiTypeName]: () => FilterPaths<N> } = {",
    ...types.map(([name, type]) => typeFilters(name, type, schema)),
    "};",
    "",
    "/** Builds fragments from the generated schema, so a field the API does not serve fails to compile. */",
    "export const fields: Fields = {",
    ...types.map(([name]) => `  ${key(name)}: fragmentBuilder(${JSON.stringify(name)}),`),
    "};",
    "",
    "/**",
    " * The RSQL expression `build` makes from type `N`'s paths, unencoded: every value quoted, so input cannot end a",
    " * value early or add a clause.",
    " */",
    "export const filterFor = <N extends ApiTypeName>(type: N, build: FilterBuilder<N>): string =>",
    "  filterWith(FILTERS[type](), build);",
    "",
  ].join("\n");
};
