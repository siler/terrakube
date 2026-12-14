// The pure paths emitter: the generated API_SCHEMA in, the typed `api`, `fields` and filter tables out. Each value
// is written out per type so tsc checks it against the mapped types the query layer declares.
import { byCodeUnit } from "./emitResources.mts";

/** One relationship as API_SCHEMA declares it. */
export type SchemaRelationship = { readonly type: string; readonly many: boolean; readonly required: boolean };

/** One type as API_SCHEMA declares it. */
export type SchemaType = {
  readonly root: boolean;
  readonly attributes: readonly string[];
  readonly relationships: Readonly<Record<string, SchemaRelationship>>;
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
// a relationship to a type outside the schema would name a node that is never declared.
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

const nodeName = (typeName: string): string => `${camel(typeName)}Node`;

const attributesName = (typeName: string): string => `${camel(typeName)}Attributes`;

const key = (name: string): string => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name));

const attributeFilters = (typeName: string, type: SchemaType): string => {
  const entries = type.attributes.map((name) => `    ${key(name)}: comparisons(root, \`\${prefix}${name}\`),`);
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

const pathBuilder = (relationship: SchemaRelationship): string => {
  if (relationship.many) {
    return "toMany";
  }
  if (relationship.required) {
    return "requiredOne";
  }
  return "optionalOne";
};

const relationshipPath = (name: string, relationship: SchemaRelationship): string => {
  return `    ${key(name)}: ${pathBuilder(relationship)}(${nodeName(relationship.type)}, \`\${path}/${name}\`, missing),`;
};

const relationshipFilter = (typeName: string, name: string, relationship: SchemaRelationship): string =>
  `    ${key(name)}: { ...${attributesName(relationship.type)}(${JSON.stringify(typeName)}, ${JSON.stringify(`${name}.`)}), id: comparisons(${JSON.stringify(typeName)}, ${JSON.stringify(`${name}.id`)}) },`;

const typeNode = (typeName: string, type: SchemaType): string => {
  const relationships = Object.entries(type.relationships);
  const quoted = JSON.stringify(typeName);
  return [
    `const ${nodeName(typeName)}: TypeNode<${quoted}> = {`,
    `  type: ${quoted},`,
    relationships.length > 0
      ? [
          "  relationships: (path, missing) => ({",
          ...relationships.map(([name, rel]) => relationshipPath(name, rel)),
          "  }),",
        ].join("\n")
      : "  relationships: () => ({}),",
    "  filters: once(() => ({",
    `    ...${attributesName(typeName)}(${quoted}, ""),`,
    `    id: comparisons(${quoted}, "id"),`,
    ...relationships.map(([name, rel]) => relationshipFilter(typeName, name, rel)),
    "  })),",
    "};",
  ].join("\n");
};

/**
 * Renders apiPaths.ts (the typed `api`, `fields` and `filterFor`) from API_SCHEMA, unformatted, importing from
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
    `import { comparisons, filterWith, once, type AttributeFilters, type Filter, type FilterPaths } from "${imports.api}/rsqlFilter";`,
    `import { optionalOne, requiredOne, toMany, type Api, type TypeNode } from "${imports.api}/jsonApiReads";`,
    `import { fragmentBuilder, type Fields } from "${imports.api}/fieldSelection";`,
    "",
    ...types.map(([name, type]) => attributeFilters(name, type)),
    "",
    ...types.map(([name, type]) => typeNode(name, type)),
    "",
    "const NODES: { readonly [N in ApiTypeName]: TypeNode<N> } = {",
    ...types.map(([name]) => `  ${key(name)}: ${nodeName(name)},`),
    "};",
    "",
    "/** The API's resources as paths, checked against the generated schema; awaiting a selected path sends one GET. */",
    "export const api: Api = {",
    ...types
      .filter(([, type]) => type.root)
      .map(([name]) => `  ${key(name)}: toMany(${nodeName(name)}, ${JSON.stringify(name)}),`),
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
    "export const filterFor = <N extends ApiTypeName>(type: N, build: (paths: FilterPaths<N>) => Filter<NoInfer<N>>): string =>",
    "  filterWith(NODES[type].filters(), build);",
    "",
  ].join("\n");
};
