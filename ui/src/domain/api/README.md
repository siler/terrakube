# Typed JSON:API reads

Builds Elide JSON:API GETs from the generated resource types. TypeScript checks fields, relationships and filter
expressions as you build them, and the response comes back as plain typed rows.

## Using it

Pages import `fields` and `filterFor` from `@/domain/generated/apiPaths`, plus `and`, `or` (`rsqlFilter`), `ids`,
`Row`, `buildQuery` and `toQueryString` (`fieldSelection`), `parseApiDocument` (`parseDocument`) and `flattenList` /
`flattenItem` (`flattenDocument`).

```ts
const WORKSPACE = fields.workspace("name", "locked", { vcs: ["vcsType"], organization: ids });

const filter = filterFor("workspace", (w) => and(w.locked.eq(false), or(w.name.contains("prod"), w.vcs.id.eq(vcsId))));

// include=vcs&fields[vcs]=vcsType&fields[workspace]=locked,name,organization,vcs&filter[workspace]=…
const query = toQueryString(buildQuery("workspace", WORKSPACE.selection), [filter]);
const { data } = await axiosInstance.get<unknown>(`workspace?${query}`);

// workspace rows: { id, name, locked, vcs: { id, vcsType } | null, organization: { id } | null }[]
const rows = flattenList("workspace", WORKSPACE.selection, parseApiDocument(data));
```

- `fields.<type>(...)` takes field names and nested relationship selections, or a fragment from `fields` for a
  relationship. Selecting a relationship includes it; `ids` asks for its linkage only, and `undefined`
  (`{ vcs: show ? ["name"] : undefined }`) leaves it out, which makes it optional on the row. A type whose selection
  ends up empty is sent as an empty `fields[type]=`, and Elide answers with ids only: `{ vcs: [] }` reads whether
  each row has a VCS, and leaving out every entry of the primary type yields `{ id }` rows.
- `Row<typeof WORKSPACE>` names a fragment's row type for props and helpers.
- `filterFor(type, build)` builds a filter for one concrete resource type. Narrow a union first. The result is a
  plain RSQL string, so pass it to `toQueryString` with the same primary type: it joins the strings with `;` (and)
  and sends them as `filter[type]`.

## How a read flows

1. `fields.…` binds a selection to its type (`apiPaths.ts`, built on `fragmentBuilder` in `fieldSelection.ts`).
2. `buildQuery` turns the selection into `include` and one `fields[type]` per type, and `toQueryString` writes them
   (`fieldSelection.ts`), with `filter[type]` from `filterFor` (`rsqlFilter.ts`).
3. The caller sends the GET; `parseApiDocument` (`parseDocument.ts`) rejects a body that isn't a JSON:API document.
4. `flattenList` / `flattenItem` (`flattenDocument.ts`) join `included` along the selection and lift attributes, so
   the runtime row matches the compile-time `Row` type.

## Files

| File                 | Callers use                                                          | The rest exists for                                                                             |
| -------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `fieldSelection.ts`  | `ids`, `Row`, `Fragment`, `Selection`, `buildQuery`, `toQueryString` | walking selections; `fragmentBuilder`, `Fields` are for `apiPaths.ts`                           |
| `rsqlFilter.ts`      | `and`, `or`, `Filter`, `FilterPaths`                                 | quoting and wildcard-safe RSQL; `comparisons`, `once`, `AttributeFilters` are for `apiPaths.ts` |
| `flattenDocument.ts` | `ApiDocument`, `flattenList`, `flattenItem`                          | turning responses into rows                                                                     |
| `parseDocument.ts`   | `parseApiDocument`                                                   | checking response bodies                                                                        |
| `schemaTypes.ts`     | (types only)                                                         | reading names, targets and cardinality off `API_SCHEMA`                                         |

## Rules it encodes

- **Included to-ones are `T | null`**, even over a NOT NULL column: Elide leaves out a related resource the reader
  can't read.
- **One field list per type per request.** Two places in a selection that ask one type for different fields make
  `buildQuery` throw, since JSON:API has a single `fields[type]`; so does naming one relationship twice with different
  selections. Field lists are sets: repeats and order don't matter, and the URL sorts them, so the same fields in
  another order send the same URL. Filters are sorted the same way.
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
- **Fragments refuse string interpolation**: a fragment in a template literal would send `[object Object]`.
