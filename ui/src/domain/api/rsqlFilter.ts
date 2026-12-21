import type { API_FIELD_METADATA, ApiAttributes, ApiDateTimeAttributes, ApiTypeName } from "../generated/apiResources";
import type { RelationshipName, TargetOf } from "./schemaTypes";

const FILTER: unique symbol = Symbol("filter");

/** An RSQL expression on type `N`, made only by the filter paths and by {@link and} and {@link or}. */
export type Filter<N extends ApiTypeName> = {
  // Only the compile-time type matters; an empty and/or has no operand to take the runtime value from.
  readonly [FILTER]: N | undefined;
  readonly rsql: string;
};

const filter = <N extends ApiTypeName>(type: N | undefined, rsql: string): Filter<N> => ({ [FILTER]: type, rsql });

// No resource has a null id, so these match every resource or none.
const MATCHES_EVERYTHING = "id=isnull=false";
const MATCHES_NOTHING = "id=isnull=true";

/** The values an attribute compares against, `null` excluded since `isNull` covers it. */
type Value<N extends ApiTypeName, A extends keyof ApiAttributes[N]> = NonNullable<ApiAttributes[N][A]>;

/** What a filter can compare: lists and maps have no RSQL comparison. */
type Scalar = string | number | boolean;

type Metadata = typeof API_FIELD_METADATA;

/** Require one concrete root: a union would permit values only one of its resources accepts. */
type SingleRoot<N extends ApiTypeName, All = N> = N extends unknown ? ([All] extends [N] ? N : never) : never;

/** A callback for one concrete resource; callers must narrow a union before building a filter. */
export type FilterBuilder<N extends ApiTypeName> = [N] extends [SingleRoot<N>]
  ? (paths: FilterPaths<N>) => Filter<NoInfer<N>>
  : never;

/** Only persisted scalars: Elide evaluates computed attributes in memory, with different null semantics. */
type ScalarAttribute<N extends ApiTypeName> = Exclude<
  {
    [A in keyof ApiAttributes[N]]-?: Value<N, A> extends Scalar ? A : never;
  }[keyof ApiAttributes[N]],
  Metadata[N]["computed"][number]
>;

/** A comparison outside the numeric domain can never equal a value; `ne` still excludes nulls. */
type Comparisons<N extends ApiTypeName, V> = {
  eq(value: V): Filter<N>;
  ne(value: V): Filter<N>;
  /** Matches a value equal to one of `values`; an empty list matches nothing. */
  in(values: readonly V[]): Filter<N>;
  isNull(): Filter<N>;
  notNull(): Filter<N>;
};

/** The free-text searches, on string attributes only. */
type Searches<N extends ApiTypeName> = {
  /**
   * Matches values containing `text`, as SQL `LIKE '%text%'`. Empty `text` puts no constraint on the read, so rows
   * whose value is null stay in. The database decides the rest, so results can differ from the literal text: `%`
   * and `_` in `text` are wildcards, `\` escapes on PostgreSQL and MySQL, and case follows the column's collation.
   */
  contains(text: string): Filter<N>;
  /** {@link Searches.contains}, ignoring case. */
  containsIgnoreCase(text: string): Filter<N>;
};

/** Elide parses UUIDs and dates before it checks for wildcards, so searching either would give a 400. */
type FreeText<T extends ApiTypeName, A extends keyof ApiAttributes[T]> =
  string extends Value<T, A>
    ? A extends ApiDateTimeAttributes[T] | keyof Metadata[T]["formats"]
      ? false
      : true
    : false;

/** Type `T`'s scalar attributes, as filters on type `N`; the generated `apiPaths.ts` builds one per type. */
export type AttributeFilters<N extends ApiTypeName, T extends ApiTypeName> = {
  readonly [A in ScalarAttribute<T>]: Comparisons<N, Value<T, A>> &
    (FreeText<T, A> extends true ? Searches<N> : unknown);
};

/** Ids filter exactly, never searched, whether a collection's own or a related resource's. */
type IdFilter<N extends ApiTypeName> = {
  eq(id: string): Filter<N>;
  /** Matches an id in `ids`; an empty list matches nothing. */
  in(ids: readonly string[]): Filter<N>;
  isNull(): Filter<N>;
  notNull(): Filter<N>;
};

/** A related resource filters on its id and its own attributes, stopping there rather than following its relationships. */
type RelationshipFilter<N extends ApiTypeName, T extends ApiTypeName> = AttributeFilters<N, T> & {
  readonly id: IdFilter<N>;
};

/**
 * The filterable paths of a type, e.g. `w.name.contains("prod")`, `w.id.in(ids)`, `w.vcs.id.eq(id)` or
 * `w.workspaceTag.tagId.eq(id)`.
 *
 * A path through a to-many relationship matches a row when some related row matches (Elide joins with LEFT JOIN and
 * DISTINCT), so `isNull` through one also matches rows that have no related row at all.
 */
export type FilterPaths<N extends ApiTypeName> = AttributeFilters<N, N> & { readonly id: IdFilter<N> } & {
  readonly [R in RelationshipName<N>]: RelationshipFilter<N, TargetOf<N, R>>;
};

const quote = (value: Scalar): string => `'${String(value).replace(/[\\']/g, (char) => `\\${char}`)}'`;

const list = (values: readonly Scalar[]): string => `(${values.map(quote).join(",")})`;

// Elide picks a wildcard match from the first value after ==, !=, =in= or =out=; range comparisons never wildcard.
const hasWildcardEdge = (value: Scalar): boolean => /^\*|\*$/.test(String(value));

const literalEq = (path: string, value: Scalar) => `(${path}=ge=${quote(value)};${path}=le=${quote(value)})`;

const literalNe = (path: string, value: Scalar) => `(${path}=lt=${quote(value)},${path}=gt=${quote(value)})`;

type NumberFormat = "int32" | "int64" | "decimal";

// Elide strips every * from numeric arguments. Check integer IDs as canonical JSON:API strings before coercion.
// BigInt keeps both the signed bounds and the decimal spelling of an integer outside JS's safe range exact.
const comparisonValue = (value: Scalar, format?: NumberFormat): Scalar | undefined => {
  if (!format) return value;
  if (format === "decimal") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    if (value.length > 20 || !/^(?:0|-?[1-9]\d*)$/.test(value)) return undefined;
  } else if (!Number.isInteger(value)) {
    return undefined;
  }
  const integer = BigInt(value);
  return BigInt.asIntN(format === "int32" ? 32 : 64, integer) === integer ? integer.toString() : undefined;
};

/** The comparisons on one attribute path, each a filter on the root type `N`; the generated `apiPaths.ts` calls it per attribute. */
export const comparisons = <N extends ApiTypeName>(root: N, path: string, format?: NumberFormat) => {
  // Elide reads a bare `**` as "ends with *", so empty text needs its own filter.
  const search = (operator: "==" | "=ini=") => (text: string) =>
    filter(root, text === "" ? MATCHES_EVERYTHING : `${path}${operator}${quote(`*${text}*`)}`);
  return {
    eq: (input: Scalar) => {
      const value = comparisonValue(input, format);
      if (value === undefined) return filter(root, MATCHES_NOTHING);
      return filter(root, hasWildcardEdge(value) ? literalEq(path, value) : `${path}==${quote(value)}`);
    },
    ne: (input: Scalar) => {
      const value = comparisonValue(input, format);
      if (value === undefined) return filter(root, `${path}=isnull=false`);
      return filter(root, hasWildcardEdge(value) ? literalNe(path, value) : `${path}!=${quote(value)}`);
    },
    in: (inputs: readonly Scalar[]) => {
      const values = format
        ? inputs.map((input) => comparisonValue(input, format)).filter((v) => v !== undefined)
        : inputs;
      // `=in=()` is not RSQL.
      if (values.length === 0) {
        return filter(root, MATCHES_NOTHING);
      }
      const plain = values.findIndex((value) => !hasWildcardEdge(value));
      if (plain === -1) {
        const ranges = values.map((value) => literalEq(path, value));
        return filter(root, ranges.length > 1 ? `(${ranges.join(",")})` : ranges[0]);
      }
      const ordered = plain > 0 ? [values[plain], ...values.filter((_, i) => i !== plain)] : values;
      return filter(root, `${path}=in=${list(ordered)}`);
    },
    contains: search("=="),
    containsIgnoreCase: search("=ini="),
    isNull: () => filter(root, `${path}=isnull=true`),
    notNull: () => filter(root, `${path}=isnull=false`),
  };
};

/** Builds a type's filter paths on first use, so loading `apiPaths.ts` doesn't build every type's up front. */
export const once = <T>(build: () => T): (() => T) => {
  let built: { value: T } | undefined;
  return () => {
    built ??= { value: build() };
    return built.value;
  };
};

const combine = <N extends ApiTypeName>(
  filters: readonly Filter<N>[],
  separator: ";" | ",",
  empty: string
): Filter<N> => {
  const [first] = filters;
  if (first === undefined) {
    return filter<N>(undefined, empty);
  }
  const rsql = filters.map((each) => each.rsql).join(separator);
  // `;` binds tighter than `,`, so an or group carries its own parentheses into any `and` it lands in.
  return filter(first[FILTER], separator === "," && filters.length > 1 ? `(${rsql})` : rsql);
};

// Infer N from every operand, then reject mixed roots. An empty group contributes no root to an enclosing group.
/** Matches when every filter matches; with no filters it matches everything, as an empty SQL `AND` would. */
export const and = <N extends ApiTypeName = never>(...filters: Filter<N & SingleRoot<N>>[]): Filter<N> =>
  combine(filters, ";", MATCHES_EVERYTHING);

/** Matches when any filter matches; with no filters it matches nothing, as an empty SQL `OR` would. */
export const or = <N extends ApiTypeName = never>(...filters: Filter<N & SingleRoot<N>>[]): Filter<N> =>
  combine(filters, ",", MATCHES_NOTHING);

/** The RSQL expression `build` makes from `paths`, unencoded: every value quoted, so input cannot end a value early or add a clause. */
export const filterWith = <N extends ApiTypeName>(
  paths: FilterPaths<N>,
  build: (paths: FilterPaths<N>) => Filter<NoInfer<N>>
): string => build(paths).rsql;
