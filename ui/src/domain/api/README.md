# Typed JSON:API reads

Builds Elide JSON:API GETs from the generated resource types. TypeScript checks fields, relationships and filter
expressions as you build them, and the response comes back as plain typed rows.

## Using it

Pages import `api`, `fields` and `filterFor` from `@/domain/generated/apiPaths`, plus `and`, `or` (`rsqlFilter`),
`ids` and `Row` (`fieldSelection`), `isReady` (`jsonApiReads`), and `useApiQuery` (`@/modules/api/apiQuery`).

```ts
const WORKSPACE = fields.workspace("name", "locked", { vcs: ["vcsType"], organization: ids });

const workspaces = api
  .organization(orgId)
  .workspace()
  .select(WORKSPACE)
  .where((w) => and(w.locked.eq(false), or(w.name.contains("prod"), w.vcs.id.eq(vcsId))));

// workspace rows: { id, name, locked, vcs: { id, vcsType } | null, organization: { id } | null }[]
const { data } = useApiQuery(workspaces);

// after a write: the path's key, not workspaces.key(), so every read under the path refreshes;
// orgId may still be loading, so the path has a key only once isReady narrows it
const orgWorkspaces = api.organization(orgId).workspace();
if (isReady(orgWorkspaces)) {
  queryClient.invalidateQueries({ queryKey: orgWorkspaces.key() });
}

// this one query's cache entry, typed
if (isReady(workspaces)) {
  const cached = queryClient.getQueryData(workspaces.key());
}
```

There are two keys. A path's `key()` is its URL segments (`["organization", orgId, "workspace"]`); a query's
`key()` adds its query string, so it names one exact cache entry. `invalidateQueries` matches by prefix, so the path
key reaches every query beneath it, whatever its fields or filter, plus item reads like `.workspace(id).select(...)`.
Passing `workspaces.key()` would refresh only this query and leave, say, a picker's name-only list stale. A different
path to the same resource (`api.workspace(id)`) has a different prefix and needs its own invalidation.

- Nothing is sent until a selected query is awaited or handed to `useApiQuery`; `.url()` shows what would be sent.
  Awaiting a query again reuses its first GET, even a failed one, so a fresh read needs a new query (`signal` and
  `where` make one).
- `select` takes field names and nested relationship selections, or one fragment from `fields`. Selecting a
  relationship includes it; `ids` asks for its linkage only, and `undefined` (`{ vcs: show ? ["name"] : undefined }`)
  leaves it out, which makes it optional on the row. A type whose selection ends up empty is sent as an empty
  `fields[type]=`, and Elide answers with ids only: `{ vcs: [] }` reads whether each row has a VCS, and leaving out
  every entry of the primary type yields `{ id }` rows.
- An id may still be loading. Passing a `string | null | undefined` id (a route parameter, a click held in state)
  builds a query `useApiQuery` leaves waiting, with no error, until a render passes the id; no ternary or `skipToken`
  is needed. A waiting query reports `isPending`, so use `isLoading` for a spinner; `refetch()` while waiting resolves
  to an error result, as with `skipToken`. Until `isReady` narrows it, such a query or path has no `key()` or `url()`
  in its type, so code outside the hook checks first: `if (isReady(query)) { const rows = await query; }`. Awaiting
  such a query, or returning it from an `async` function, fails to compile. `undefined`, `null` and `""` all count as
  missing; a query that is sent anyway (through a cast or `Promise.all`) rejects rather than waiting, since it can
  never become ready. Only `organization()` with no argument is the collection.
- `Row<typeof WORKSPACE>` names a fragment's row type for props and helpers.
- `filterFor(type, build)` makes the same RSQL string for hand-written URLs.
  Narrow a union first and use the resulting plain string with the same primary resource type.

## How a read flows

1. `api.…` walks the URL (`apiPaths.ts`, built on `toMany`/`requiredOne`/`optionalOne` in `jsonApiReads.ts`).
2. `.select(...)` turns the selection into `include` and one `fields[type]` per type (`buildQuery`, `toQueryString`
   in `fieldSelection.ts`), and `.where(...)` adds `filter[type]` (`rsqlFilter.ts`).
3. Awaiting sends one GET through the app's axios instance; `parseApiDocument` (`parseDocument.ts`) rejects a body
   that isn't a JSON:API document.
4. `flattenList` / `flattenItem` (`flattenDocument.ts`) join `included` along the selection and lift attributes, so
   the runtime row matches the compile-time `Row` type.

## Files

| File                 | Callers use                                     | The rest exists for                                                                                     |
| -------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `jsonApiReads.ts`    | `isReady`, `MaybeId`, `ApiQuery`, `ApiQueryKey` | path and query objects; `toMany`, `requiredOne`, `optionalOne`, `TypeNode`, `Api` are for `apiPaths.ts` |
| `fieldSelection.ts`  | `ids`, `Row`, `Fragment`, `Selection`           | turning selections into query strings; `fragmentBuilder`, `Fields` are for `apiPaths.ts`                |
| `rsqlFilter.ts`      | `and`, `or`, `Filter`, `FilterPaths`            | quoting and wildcard-safe RSQL; `comparisons`, `once`, `AttributeFilters` are for `apiPaths.ts`         |
| `flattenDocument.ts` | `ApiDocument`                                   | turning responses into rows                                                                             |
| `parseDocument.ts`   | `parseApiDocument`                              | checking response bodies                                                                                |
| `schemaTypes.ts`     | (types only)                                    | reading names, targets and cardinality off `API_SCHEMA`                                                 |

## Rules it encodes

- **Included to-ones are `T | null`**, even over a NOT NULL column: Elide leaves out a related resource the reader
  can't read. Read as a path, a to-one by id (`api.workspace(id).vcs(vcsId)`) is non-null, and Elide answers 404 when
  it is missing. Without an id an optional one may be `null`, and a required one (`api.job(id).workspace()`) stays
  non-null and rejects on `null`, since there the empty answer means the reader can't read the target.
- **One field list per type per request.** Two paths that ask one type for different fields throw at `select`, since
  JSON:API has a single `fields[type]`; so does naming one relationship twice with different selections. Field lists
  are sets: repeats and order don't matter, and the URL sorts them, so the same fields in another order share one
  request and cache entry. `where` clauses are sorted the same way.
- **A filter covers its whole type.** Elide applies `filter[type]` to every relationship of that type in the
  response, included or linkage only, not just to the list being read. `where` throws when the selection reaches the
  filtered type again (`organization: [{ workspace: ids }]` on a workspace list); read those in a separate query.
- **Cache keys come from the URL**, ids decoded (see "Using it" for path vs query keys).
- **Filter values are always quoted**, and a value starting or ending in `*` is never a wildcard: `eq`/`ne` on one
  use range comparisons, and so does `in` when every value has a `*` edge; otherwise `in` puts a plain value first,
  and Elide matches the rest literally.
- **Numeric filters respect the Java type.** Integers must fit the signed `int32` or `int64` range; decimals must
  be finite. Integer IDs are canonical decimal strings, so `"42*"` cannot silently match job `42`. For an invalid
  value, `eq` matches nothing, `ne` matches non-null values and `in` ignores that entry.
- **Computed attributes are selectable but not filterable.** Elide evaluates those filters in memory, where
  to-many null tests differ from database joins.
- **Filter input never throws**, since queries are built during render: a lone surrogate is sent as U+FFFD,
  `contains("")` puts no constraint on the read (an empty search box filters nothing out), `in([])` matches nothing,
  `and()` matches everything and `or()` matches nothing, so a clause list built at runtime can be spread in as it is.
- **A path through a to-many relationship matches when some related row does** (Elide joins with LEFT JOIN and
  DISTINCT): `w.job.status.eq(...)` keeps a workspace with any such job, and `isNull` through it also keeps rows with
  no related row.
- **Searches are SQL `LIKE`, so the database has the last word**: `%` and `_` in the text are wildcards, `\` is an
  escape on PostgreSQL and MySQL, and case follows the column's collation. Elide sends no `ESCAPE` clause and the
  databases disagree on escaping, so the client can't make the match literal. Only free-text attributes offer
  searches, not enums, UUIDs or dates: Elide parses UUIDs and dates before looking for wildcards.

## Known gaps

- **Numeric attributes use JavaScript `number`.** An integer outside the safe range may have lost precision before
  the filter sees it. Integer IDs stay strings and do not have this limitation.
- **`Promise.all` and `Awaited` type a query that may lack an id as `never`** instead of failing to compile.
- **List reads are not paged.** Elide caps an unpaged read at the type's default page size (500; `@Paginate` raises
  workspaces, projects and tags to 10,000) and gives no sign that it stopped, so a list longer than that comes back
  short. Explicit `page[...]` would fail anyway for Job and Project: their read permissions are `OperationCheck`s, and
  Elide answers `400 Cannot paginate` for those. Supporting long lists needs a proper paging design, likely on the API
  side.
- **Fragments refuse string interpolation**: a fragment in a template literal would send `[object Object]`.
