import type { ApiAttributes, ApiTypeName } from "../generated/apiResources";
import type { IsMany, RelationshipName, TargetOf } from "./schemaTypes";

/** A reference to one resource. */
type Identifier<N extends ApiTypeName> = { type: N; id: string };

/** A relationship's `data`: an identifier or null when to-one, a list when to-many. */
type RelationshipData<N extends ApiTypeName, R extends RelationshipName<N>> =
  IsMany<N, R> extends true ? Identifier<TargetOf<N, R>>[] : Identifier<TargetOf<N, R>> | null;

/** The attributes a write may set; the API leaves the rest unchanged or defaulted. */
export type WriteAttributes<N extends ApiTypeName> = Partial<ApiAttributes[N]>;

/** Form state holds what the user typed, never the API's nulls, so the write attributes' optionality and nullability are stripped. */
export type FormValues<N extends ApiTypeName> = {
  [K in keyof WriteAttributes<N>]-?: Exclude<WriteAttributes<N>[K], null>;
};

/** The `relationships` member of a write body: any of the type's relationships, each with its target's linkage. */
type Linkage<N extends ApiTypeName> = { [R in RelationshipName<N>]?: { data: RelationshipData<N, R> } };

/** A new resource's `data`; JSON:API lets a create omit `attributes`. */
type CreateData<N extends ApiTypeName> = { type: N; attributes?: WriteAttributes<N>; relationships?: Linkage<N> };

/** The body of a POST whose resource the server names; `id?: never` keeps a maybe-undefined id from posing as a create. */
export type CreateBody<N extends ApiTypeName> = { data: CreateData<N> & { id?: never } };

/** The body of a PATCH to a resource. */
export type UpdateBody<N extends ApiTypeName> = {
  data: { type: N; id: string; attributes?: WriteAttributes<N>; relationships?: Linkage<N> };
};

/** The body of a write to `/{type}/{id}/relationships/{relationship}`. */
export type RelationshipBody<N extends ApiTypeName, R extends RelationshipName<N>> = { data: RelationshipData<N, R> };
