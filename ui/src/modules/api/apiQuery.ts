import { skipToken, useQuery, type SkipToken, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";
import { useId } from "react";
import { isReady, type ApiQueryKey, type MaybeApiQuery } from "@/domain/api/jsonApiReads";

// One entry per skipped hook: a shared one would hand one hook's initial data to every other skipped hook.
const skippedKey = (hookId: string): ApiQueryKey => ["api-query", "skipped", hookId];

type KeyAndFn<R> = Pick<UseQueryOptions<R, Error, R, ApiQueryKey>, "queryKey" | "queryFn">;

const keyAndFn = <R>(query: MaybeApiQuery<R> | SkipToken, hookId: string): KeyAndFn<R> => {
  if (query === skipToken || !isReady(query)) {
    return { queryKey: skippedKey(hookId), queryFn: skipToken };
  }
  return { queryKey: query.key(), queryFn: ({ signal }) => Promise.resolve(query.signal(signal)) };
};

/**
 * Reads a typed JSON:API query through TanStack Query, cached under the query's URL-derived key.
 *
 * A query built from an id that hasn't arrived yet (`undefined`, `null` or `""`) waits, idle, until a render passes
 * one: `useApiQuery(api.organization(orgId).tag(editingId).select(TAG_FIELDS))`. `skipToken` skips for other reasons.
 * While it waits it reports `isPending` (use `isLoading` for spinners); `refetch()` resolves to an error result.
 *
 * After a write, refresh everything under a path: `queryClient.invalidateQueries({ queryKey: tags.key() })`, where a
 * path built from an id that may be missing (`tags = api.organization(orgId).tag()`) is narrowed with `isReady` first.
 */
export function useApiQuery<R, TData = R>(
  query: MaybeApiQuery<R> | SkipToken,
  options?: Omit<UseQueryOptions<R, Error, TData, ApiQueryKey>, "queryKey" | "queryFn">
): UseQueryResult<TData, Error> {
  const hookId = useId();
  return useQuery<R, Error, TData, ApiQueryKey>({ ...options, ...keyAndFn(query, hookId) });
}
