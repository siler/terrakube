import type { DataTag } from "@tanstack/react-query";
import axiosInstance from "@/config/axiosConfig";
import type { API_SCHEMA, ApiTypeName } from "../generated/apiResources";
import { filterWith, type Filter, type FilterPaths } from "./rsqlFilter";
import { parseApiDocument } from "./parseDocument";
import { flattenItem, flattenList, type ApiDocument } from "./flattenDocument";
import type { IsMany, IsRequired, RelationshipName, TargetOf } from "./schemaTypes";
import {
  buildQuery,
  encodeText,
  fragment,
  isFragment,
  SELECTED,
  toQueryString,
  type Fragment,
  type QueryParts,
  type Row,
  type Selected,
  type Selection,
  type SelectionArguments,
} from "./fieldSelection";

/** The types the API serves at the top level; the rest are reached only through a parent's path. */
type RootTypeName = {
  [N in ApiTypeName]: (typeof API_SCHEMA)[N]["root"] extends true ? N : never;
}[ApiTypeName];

/** A TanStack Query key: the path's URL segments, ids decoded, so a path's key prefixes everything beneath it. */
export type ApiQueryKey = readonly string[];

/** A query's key, tagged with the rows it caches so TanStack's cache reads and writes by that key are typed. */
export type ApiDataKey<R> = DataTag<ApiQueryKey, R, Error>;

/** An id that may not be known yet; a path built from one is ready only once {@link isReady} says so. */
export type MaybeId = string | null | undefined;

/** Whether a query's or path's ids were all present when it was built; only those can be sent or keyed. */
const READY: unique symbol = Symbol("ready");

// Type-only: carries a query's rows to `useApiQuery` without making a query that may not be ready awaitable.
declare const ROWS: unique symbol;

/** The rows a query reads, as a type only. */
type Reads<R> = { readonly [ROWS]?: () => R };

/** The rows any query reads. */
export type RowsOf<Q> = Q extends Reads<infer R> ? R : never;

/** Any item or list query that can be sent, as the TanStack hook takes it. */
export type ApiQuery<R> = PromiseLike<R> &
  Reads<R> & {
    readonly [READY]: boolean;
    key(): ApiDataKey<R>;
    url(): string;
    signal(signal: AbortSignal): PromiseLike<R>;
  };

/** Any item or list query, perhaps built from a missing id; `useApiQuery` skips it until the id arrives. */
export type MaybeApiQuery<R> = Reads<R> & { readonly [READY]: boolean };

/** What every query offers; `Q` is the query's own type. */
interface QueryCore<N extends ApiTypeName, S extends Selection<N>, R, Q> extends Selected<N, S>, Reads<R> {
  readonly [READY]: boolean;
  /** Cancels the request when `signal` aborts; the awaited query then rejects with axios's cancel error. */
  signal(signal: AbortSignal): Q;
}

/** What a query whose ids are all known adds: being awaited, which sends one GET that later awaits share. */
interface Sendable<R> extends PromiseLike<R> {
  /** The path's key plus the query string, so queries asking for different fields or filters are cached apart. */
  key(): ApiDataKey<R>;
  /** The request path and query string, relative to the API base URL. */
  url(): string;
}

// Type-only: no value has this type, so nothing can be passed to a maybe query's `then`.
declare const NOT_READY: unique symbol;

/** What a maybe query's `then` asks for and no caller can supply. */
type NotReady = { readonly [NOT_READY]: true };

/** What a query that may lack an id has in place of being awaitable. */
interface Unsendable {
  /**
   * Makes `await` on the query a compile error; without a `then`, it would resolve to the query itself. The callback
   * keeps a ready query's `then` assignable, so {@link isReady} narrows a maybe query to exactly its ready form.
   */
  then(notReady: NotReady | ((value: never) => NotReady | PromiseLike<NotReady>) | null | undefined): unknown;
}

/** One resource's selected fields, built from an id that may be missing, so it can't be sent until narrowed. */
interface MaybeItemQuery<N extends ApiTypeName, S extends Selection<N>, Empty extends null>
  extends QueryCore<N, S, Row<Fragment<N, S>> | Empty, MaybeItemQuery<N, S, Empty>>, Unsendable {}

/** One resource's selected fields, sent when awaited; `Empty` is `null` when the path may point at nothing. */
interface ReadyItemQuery<N extends ApiTypeName, S extends Selection<N>, Empty extends null>
  extends
    QueryCore<N, S, Row<Fragment<N, S>> | Empty, ReadyItemQuery<N, S, Empty>>,
    Sendable<Row<Fragment<N, S>> | Empty> {}

/** An item query; `Maybe` is `true` when it was built from an id that may be missing. */
type ItemQuery<N extends ApiTypeName, S extends Selection<N>, Empty extends null, Maybe extends boolean> = [
  Maybe,
] extends [true]
  ? MaybeItemQuery<N, S, Empty>
  : ReadyItemQuery<N, S, Empty>;

/** Narrowing a list read to the resources a filter matches, whether or not the list can be sent yet. */
interface Filterable<N extends ApiTypeName, Q> {
  /**
   * Keeps the resources `build` matches; a second `where` must match as well. Throws when the selection reaches this
   * type again through a relationship, since Elide applies `filter[type]` to every relationship of that type in the
   * response, so those relationships would silently come back filtered too.
   */
  where(build: (paths: FilterPaths<N>) => Filter<N>): Q;
}

/** A list of resources' selected fields, built from an id that may be missing, so it can't be sent until narrowed. */
interface MaybeListQuery<N extends ApiTypeName, S extends Selection<N>>
  extends
    QueryCore<N, S, Row<Fragment<N, S>>[], MaybeListQuery<N, S>>,
    Filterable<N, MaybeListQuery<N, S>>,
    Unsendable {}

/**
 * A list of resources' selected fields, sent when awaited. It is never paged: Elide returns at most the type's
 * default page size (500, or `@Paginate`'s: 10,000 for workspaces, projects and tags) and says nothing when it stops there.
 */
interface ReadyListQuery<N extends ApiTypeName, S extends Selection<N>>
  extends
    QueryCore<N, S, Row<Fragment<N, S>>[], ReadyListQuery<N, S>>,
    Filterable<N, ReadyListQuery<N, S>>,
    Sendable<Row<Fragment<N, S>>[]> {}

/** A list query; `Maybe` is `true` when it was built from an id that may be missing. */
type ListQuery<N extends ApiTypeName, S extends Selection<N>, Maybe extends boolean> = [Maybe] extends [true]
  ? MaybeListQuery<N, S>
  : ReadyListQuery<N, S>;

/** A path's key, which only a path whose ids are all known has; {@link isReady} tells which it is. */
type PathKey<Maybe extends boolean> = { readonly [READY]: boolean } & ([Maybe] extends [true]
  ? unknown
  : { key(): ApiQueryKey });

// The `MaybeId` overload goes last because a point-free `ids.map(api.organization)` infers from the last signature.
/** A to-many relationship: one related resource by id, or all of them. An id that may be missing makes `Maybe` paths. */
type ToManyPath<N extends ApiTypeName, Maybe extends boolean> = {
  (): CollectionPath<N, Maybe>;
  (id: string): ItemPath<N, never, Maybe>;
  (id: MaybeId): ItemPath<N, never, true>;
};

/**
 * A to-one relationship: selecting it ends the path, but its id lets the path continue, as Elide's URLs allow. By id
 * it is never empty, since Elide answers an id it can't find or let the reader see with 404.
 */
type ToOnePath<N extends ApiTypeName, Empty extends null, Maybe extends boolean> = {
  (): TerminalPath<N, Empty, Maybe>;
  (id: string): ItemPath<N, never, Maybe>;
  (id: MaybeId): ItemPath<N, never, true>;
};

/** The relationships a resource's path continues through; a to-one without an id ends the path, as Elide's URLs do. */
type RelationshipPaths<N extends ApiTypeName, Maybe extends boolean> = {
  readonly [R in RelationshipName<N>]: IsMany<N, R> extends true
    ? ToManyPath<TargetOf<N, R>, Maybe>
    : ToOnePath<TargetOf<N, R>, IsRequired<N, R> extends true ? never : null, Maybe>;
};

/** A path that can only be selected; `Empty` is `null` when it may point at nothing. */
type TerminalPath<N extends ApiTypeName, Empty extends null, Maybe extends boolean> = PathKey<Maybe> & {
  select<const S extends Selection<N>>(fragment: Fragment<N, S>): ItemQuery<N, S, Empty, Maybe>;
  select<const S extends SelectionArguments<N>>(...selection: S): ItemQuery<N, S, Empty, Maybe>;
};

/** The path to one resource by id; nothing is sent until it is selected and awaited. */
type ItemPath<N extends ApiTypeName, Empty extends null, Maybe extends boolean> = RelationshipPaths<N, Maybe> &
  TerminalPath<N, Empty, Maybe>;

/** The path to a list of resources; nothing is sent until it is selected and awaited. */
type CollectionPath<N extends ApiTypeName, Maybe extends boolean> = PathKey<Maybe> & {
  select<const S extends Selection<N>>(fragment: Fragment<N, S>): ListQuery<N, S, Maybe>;
  select<const S extends SelectionArguments<N>>(...selection: S): ListQuery<N, S, Maybe>;
};

/** Every root type's item and collection paths, e.g. `api.organization(id).workspace()`; the type of the generated `api`. */
export type Api = { readonly [N in RootTypeName]: ToManyPath<N, false> };

/**
 * What the generated schema knows of one type: its relationships as paths and its filterable paths. One per type in
 * `apiPaths.ts`. `missing` names where the path lost an id, if it has.
 */
export type TypeNode<N extends ApiTypeName> = {
  readonly type: N;
  readonly relationships: <Maybe extends boolean>(path: string, missing?: string) => RelationshipPaths<N, Maybe>;
  readonly filters: () => FilterPaths<N>;
};

/** How a query sends its request; one per query, carried through `signal` and `where`. */
type Request<N extends ApiTypeName, S extends Selection<N>> = {
  node: TypeNode<N>;
  path: string;
  fragment: Fragment<N, S>;
  parts: QueryParts;
  filters: readonly string[];
  signal?: AbortSignal;
  /** The path that lacked an id, when one did; such a request is never sent. */
  missing?: string;
};

const noIdYet = (missing: string) =>
  new Error(
    `No id yet for ${missing}; narrow the query with isReady, or hand it to useApiQuery, which waits for the id`
  );

// The types stop an await, an async return and key(), but a cast, an empty string or Promise.all gets here.
const assertIds = (missing: string | undefined): void => {
  if (missing !== undefined) {
    throw noIdYet(missing);
  }
};

const pathKey = (path: string): ApiQueryKey => path.split("/").map(decodeURIComponent);

// The tag exists only in the type, as with TanStack's own queryOptions; the key at runtime is the plain segments.
function dataKey<R>(key: ApiQueryKey): ApiDataKey<R>;
function dataKey(key: ApiQueryKey): ApiQueryKey {
  return key;
}

const urlOf = <N extends ApiTypeName, S extends Selection<N>>(request: Request<N, S>) => {
  assertIds(request.missing);
  return `${request.path}?${toQueryString(request.parts, request.filters)}`;
};

const fetchDocument = async <N extends ApiTypeName, S extends Selection<N>>(request: Request<N, S>) => {
  const { data } = await axiosInstance.get<unknown>(urlOf(request), { signal: request.signal });
  return parseApiDocument(data);
};

/** What item and list queries share: the fragment, the URL and sending on await, `read` shaping the document. */
const sentQuery = <N extends ApiTypeName, S extends Selection<N>, R>(
  request: Request<N, S>,
  read: (document: ApiDocument) => R
): Omit<QueryCore<N, S, R, never>, "signal"> & Sendable<R> => {
  let sent: Promise<R> | undefined;
  return {
    [SELECTED]: request.fragment,
    [READY]: request.missing === undefined,
    key: () => {
      assertIds(request.missing);
      return dataKey<R>([...pathKey(request.path), toQueryString(request.parts, request.filters)]);
    },
    url: () => urlOf(request),
    then: (onFulfilled, onRejected) => {
      sent ??= fetchDocument(request).then(read);
      return sent.then(onFulfilled, onRejected);
    },
  };
};

const listQuery = <N extends ApiTypeName, S extends Selection<N>>(request: Request<N, S>): ReadyListQuery<N, S> => ({
  ...sentQuery(request, (document) => flattenList(request.node.type, request.fragment.selection, document)),
  signal: (signal) => listQuery({ ...request, signal }),
  where: (build) => {
    const reached = request.parts.related.get(request.node.type);
    if (reached !== undefined) {
      throw new Error(
        `where would also filter ${reached.join(", ")}: Elide applies filter[${request.node.type}] to every ${request.node.type} in the response; read those in a separate query`
      );
    }
    return listQuery({ ...request, filters: [...request.filters, filterWith(request.node.filters(), build)] });
  },
});

const itemQuery = <N extends ApiTypeName, S extends Selection<N>, Empty extends null>(
  request: Request<N, S>,
  empty: () => Empty
): ReadyItemQuery<N, S, Empty> => ({
  ...sentQuery(request, (document) => flattenItem(request.node.type, request.fragment.selection, document) ?? empty()),
  signal: (signal) => itemQuery({ ...request, signal }, empty),
});

/** Whether `select` was handed one fragment rather than a selection's entries, which are never fragments. */
const isFragmentArgument = <N extends ApiTypeName, S extends Selection<N>>(
  args: readonly [Fragment<N, S>] | S
): args is readonly [Fragment<N, S>] => args.length === 1 && isFragment(args[0]);

// Built at select time so conflicting selections throw where the query is written, not where it is awaited.
const request = <N extends ApiTypeName, S extends Selection<N>>(
  node: TypeNode<N>,
  path: string,
  missing: string | undefined,
  args: readonly [Fragment<N, S>] | S
): Request<N, S> => {
  const selected = isFragmentArgument(args) ? args[0] : fragment(node.type, args);
  return { node, path, missing, fragment: selected, parts: buildQuery(node.type, selected.selection), filters: [] };
};

const collectionPath = <N extends ApiTypeName>(
  node: TypeNode<N>,
  path: string,
  missing: string | undefined
): CollectionPath<N, false> => ({
  [READY]: missing === undefined,
  key: () => {
    assertIds(missing);
    return pathKey(path);
  },
  select: <const S extends Selection<N>>(...args: readonly [Fragment<N, S>] | S) =>
    listQuery(request(node, path, missing, args)),
});

const terminalPath = <N extends ApiTypeName, Empty extends null>(
  node: TypeNode<N>,
  path: string,
  missing: string | undefined,
  empty: () => Empty
): TerminalPath<N, Empty, false> => ({
  [READY]: missing === undefined,
  key: () => {
    assertIds(missing);
    return pathKey(path);
  },
  select: <const S extends Selection<N>>(...args: readonly [Fragment<N, S>] | S) =>
    itemQuery(request(node, path, missing, args), empty),
});

const itemPath = <N extends ApiTypeName, Empty extends null>(
  node: TypeNode<N>,
  path: string,
  missing: string | undefined,
  empty: () => Empty
): ItemPath<N, Empty, false> => ({
  ...node.relationships<false>(path, missing),
  ...terminalPath(node, path, missing, empty),
});

// Elide answers a missing resource by id with 404, so an empty document there means the API broke its contract.
const notFound = (path: string) => (): never => {
  throw new Error(`${path} returned no resource`);
};

// Elide drops a related resource the reader can't read, so a NOT NULL to-one read as a path can still be empty.
const hidden = (path: string) => (): never => {
  throw new Error(`${path} returned no resource; the reader may not be allowed to read it`);
};

const absent = (): null => null;

/** Where one resource's path leads, and where the path first lacked an id, if it has. */
type Item = { path: string; missing: string | undefined };

// An id still loading is `undefined`, `null` or `""`; sending `organization/` or `organization//workspace` would read
// the wrong resource, so the path is marked and never sent.
const itemOf = (path: string, id: MaybeId, missing: string | undefined): Item => {
  if (id === undefined || id === null || id === "") {
    return { path: `${path}/:id`, missing: missing ?? path };
  }
  return { path: `${path}/${encodeText(id)}`, missing };
};

/**
 * A to-many relationship's path, or a root type's when `path` is the type name; `missing` names where a parent path
 * lacked an id. Called by the generated `apiPaths.ts`.
 */
export function toMany<N extends ApiTypeName, Maybe extends boolean = false>(
  node: TypeNode<N>,
  path: string,
  missing?: string
): ToManyPath<N, Maybe>;
export function toMany<N extends ApiTypeName>(node: TypeNode<N>, path: string, missing?: string): ToManyPath<N, false> {
  function to(): CollectionPath<N, false>;
  function to(id: string): ItemPath<N, never, false>;
  function to(id: MaybeId): ItemPath<N, never, true>;
  // Arity, not `undefined`, picks the collection, so an id that is still loading never reads every resource.
  function to(
    ...args: [] | [MaybeId]
  ): ItemPath<N, never, false> | ItemPath<N, never, true> | CollectionPath<N, false> {
    if (args.length === 0) {
      return collectionPath(node, path, missing);
    }
    const item = itemOf(path, args[0], missing);
    return itemPath(node, item.path, item.missing, notFound(item.path));
  }
  return to;
}

function toOne<N extends ApiTypeName, Empty extends null>(
  node: TypeNode<N>,
  path: string,
  missing: string | undefined,
  emptyAt: (url: string) => () => Empty
): ToOnePath<N, Empty, false> {
  function to(): TerminalPath<N, Empty, false>;
  function to(id: string): ItemPath<N, never, false>;
  function to(id: MaybeId): ItemPath<N, never, true>;
  function to(
    ...args: [] | [MaybeId]
  ): TerminalPath<N, Empty, false> | ItemPath<N, never, false> | ItemPath<N, never, true> {
    if (args.length === 0) {
      return terminalPath(node, path, missing, emptyAt(path));
    }
    const item = itemOf(path, args[0], missing);
    return itemPath(node, item.path, item.missing, notFound(item.path));
  }
  return to;
}

/**
 * A to-one relationship whose join column is NOT NULL, so selecting it yields a row or rejects (when the reader
 * can't read the target); called by the generated `apiPaths.ts`.
 */
export function requiredOne<N extends ApiTypeName, Maybe extends boolean = false>(
  node: TypeNode<N>,
  path: string,
  missing?: string
): ToOnePath<N, never, Maybe>;
export function requiredOne<N extends ApiTypeName>(
  node: TypeNode<N>,
  path: string,
  missing?: string
): ToOnePath<N, never, false> {
  return toOne(node, path, missing, hidden);
}

/** A to-one relationship that may point at nothing, so selecting it may yield null; called by the generated `apiPaths.ts`. */
export function optionalOne<N extends ApiTypeName, Maybe extends boolean = false>(
  node: TypeNode<N>,
  path: string,
  missing?: string
): ToOnePath<N, null, Maybe>;
export function optionalOne<N extends ApiTypeName>(
  node: TypeNode<N>,
  path: string,
  missing?: string
): ToOnePath<N, null, false> {
  return toOne(node, path, missing, () => absent);
}

/** What {@link isReady} adds to a query or path: a maybe query becomes its ready form, a path gains its key. */
type ReadyOf<Q> =
  Q extends MaybeListQuery<infer N, infer S>
    ? ReadyListQuery<N, S>
    : Q extends MaybeItemQuery<infer N, infer S, infer Empty>
      ? ReadyItemQuery<N, S, Empty>
      : Q extends { select: unknown }
        ? Q & { key(): ApiQueryKey }
        : ApiQuery<RowsOf<Q>>;

/**
 * Whether every id of `query` (or of a path) was present, so it can be awaited, keyed and sent. `useApiQuery` checks
 * this itself; code outside the hook (an event handler, say) narrows with it before awaiting or calling `key()`.
 */
export const isReady = <Q extends { readonly [READY]: boolean }>(query: Q): query is Extract<ReadyOf<Q>, Q> =>
  query[READY];
