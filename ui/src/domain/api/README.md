# Typed JSON:API reads

Builds Elide JSON:API GETs from the generated resource types, so a wrong field, relationship or filter is a compile
error rather than a blank page, and the response comes back as plain typed rows.

## Using it

Pages import `api`, `fields` and `filterFor` from `@/domain/generated/apiPaths`, plus `and`, `or` (`rsqlFilter`),
`ids` and `Row` (`fieldSelection`), and `useApiQuery` (`@/modules/api/apiQuery`).

```ts
const WORKSPACE = fields.workspace("name", "locked", { vcs: ["vcsType"], organization: ids });

const workspaces = api
  .organization(orgId)
  .workspace()
  .select(WORKSPACE)
  .where((w) => and(w.locked.eq(false), or(w.name.contains("prod"), w.vcs.id.eq(vcsId))));

// workspace rows: { id, name, locked, vcs: { id, vcsType } | null, organization: { id } | null }[]
const { data } = useApiQuery(workspaces);

// after a write, refresh every read under the path
queryClient.invalidateQueries({ queryKey: api.organization(orgId).workspace().key() });
```

- Nothing is sent until a selected query is awaited or handed to `useApiQuery`; `.url()` shows what would be sent.
- `select` takes field names and nested relationship selections, or one fragment from `fields`. Selecting a
  relationship includes it; `ids` asks for its linkage only.
- `Row<typeof WORKSPACE>` names a fragment's row type for props and helpers.
- `filterFor(type, build)` makes the same RSQL string for hand-written URLs.

## How a read flows

1. `api.…` walks the URL (`apiPaths.ts`, built on `toMany`/`requiredOne`/`optionalOne` in `jsonApiReads.ts`).
2. `.select(...)` turns the selection into `include` and one `fields[type]` per type (`buildQuery`, `toQueryString`
   in `fieldSelection.ts`), and `.where(...)` adds `filter[type]` (`rsqlFilter.ts`).
3. Awaiting sends one GET through the app's axios instance; `parseApiDocument` (`parseDocument.ts`) rejects a body
   that isn't a JSON:API document.
4. `flattenList` / `flattenItem` (`flattenDocument.ts`) join `included` along the selection and lift attributes, so
   the runtime row matches the compile-time `Row` type.

## Files

| File                 | Callers use                           | The rest exists for                                                                                     |
| -------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `jsonApiReads.ts`    | `ApiQuery`, `ApiQueryKey`             | path and query objects; `toMany`, `requiredOne`, `optionalOne`, `TypeNode`, `Api` are for `apiPaths.ts` |
| `fieldSelection.ts`  | `ids`, `Row`, `Fragment`, `Selection` | turning selections into query strings; `fragmentBuilder`, `Fields` are for `apiPaths.ts`                |
| `rsqlFilter.ts`      | `and`, `or`, `Filter`, `FilterPaths`  | quoting and wildcard-safe RSQL; `comparisons`, `once`, `AttributeFilters` are for `apiPaths.ts`         |
| `flattenDocument.ts` | `ApiDocument`                         | turning responses into rows                                                                             |
| `parseDocument.ts`   | `parseApiDocument`                    | checking response bodies                                                                                |
| `schemaTypes.ts`     | (types only)                          | reading names, targets and cardinality off `API_SCHEMA`                                                 |

## Rules it encodes

- **Included to-ones are `T | null`**, even over a NOT NULL column: Elide leaves out a related resource the reader
  can't read. Reading a required relationship as a path (`api.job(id).workspace()`) stays non-null and throws on
  `null`.
- **One field list per type per request.** Two paths that ask one type for different fields throw at `select`, since
  JSON:API has a single `fields[type]`.
- **Cache keys come from the URL.** A path's `key()` is its segments, ids decoded; a query's adds the query string,
  so a path key prefixes every query beneath it. Two paths to one resource are two keys.
- **Filter values are always quoted**, and `eq`/`ne`/`in` on a value starting or ending in `*` use range comparisons,
  because Elide would otherwise treat it as a wildcard.
- **Fragments refuse string interpolation**: a fragment in a template literal would send `[object Object]`.
