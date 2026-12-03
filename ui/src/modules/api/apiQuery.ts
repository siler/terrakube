import { skipToken, useQuery, type SkipToken, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";
import { useId } from "react";
import type { ApiQuery, ApiQueryKey } from "@/domain/api/jsonApiReads";

// One entry per skipped hook: a shared one would hand one hook's initial data to every other skipped hook.
const skippedKey = (hookId: string): ApiQueryKey => ["api-query", "skipped", hookId];

type KeyAndFn<R> = Pick<UseQueryOptions<R, Error, R, ApiQueryKey>, "queryKey" | "queryFn">;

const keyAndFn = <R>(query: ApiQuery<R> | SkipToken, hookId: string): KeyAndFn<R> =>
  query === skipToken
    ? { queryKey: skippedKey(hookId), queryFn: skipToken }
    : { queryKey: query.key(), queryFn: ({ signal }) => Promise.resolve(query.signal(signal)) };

/**
 * Reads a typed JSON:API query through TanStack Query, cached under the query's URL-derived key.
 *
 * Input that only arrives later (an id picked by a click) stays in state, with `skipToken` until then:
 * `useApiQuery(editingId ? api.organization(orgId).tag(editingId).select(TAG_FIELDS) : skipToken)`.
 *
 * After a write, refresh everything under a path: `queryClient.invalidateQueries({ queryKey: api.organization(orgId).tag().key() })`.
 */
export function useApiQuery<R, TData = R>(
  query: ApiQuery<R> | SkipToken,
  options?: Omit<UseQueryOptions<R, Error, TData, ApiQueryKey>, "queryKey" | "queryFn">
): UseQueryResult<TData, Error> {
  const hookId = useId();
  return useQuery<R, Error, TData, ApiQueryKey>({ ...options, ...keyAndFn(query, hookId) });
}
