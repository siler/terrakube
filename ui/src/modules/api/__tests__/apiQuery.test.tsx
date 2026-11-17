import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider, skipToken, type QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import axiosInstance from "@/config/axiosConfig";
import { api } from "@/domain/generated/apiPaths";
import { axiosResponse } from "@/testUtils/fakeAxiosResponse";
import { createQueryClient } from "../queryClient";
import { useApiQuery } from "../apiQuery";

jest.mock("@/config/axiosConfig", () => ({ __esModule: true, default: { get: jest.fn() } }));

const get = jest.mocked(axiosInstance.get);

const tagList = (id: string, name: string) => ({ data: [{ type: "tag", id, attributes: { name } }] });
const tagItem = (id: string, name: string) => ({ data: { type: "tag", id, attributes: { name } } });
const pathOf = (url: unknown) => String(url).split("?")[0];
const requestsTo = (path: string) => get.mock.calls.filter(([url]) => pathOf(url) === path).length;
const tags = (organizationId = "o") => api.organization(organizationId).tag().select("name");

type TagRows = Awaited<ReturnType<typeof tags>>;
// True only when A and B are the same type, so `any` or `unknown` fails it.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

describe("useApiQuery", () => {
  beforeEach(() => {
    get.mockReset();
    client = createQueryClient();
  });

  afterEach(() => client.clear());

  it("types the data of each query shape, and the cache entry under a query's key", async () => {
    get.mockResolvedValue(axiosResponse({ data: tagList("t1", "a") }));
    const { result } = renderHook(
      ({ id }: { id?: string }) =>
        [
          useApiQuery(tags()).data,
          useApiQuery(api.organization("o").tag(id).select("name")).data,
          useApiQuery(tags(), { select: (rows) => rows.length }).data,
          client.getQueryData(tags().key()),
        ] as const,
      { wrapper, initialProps: {} }
    );
    type Shapes = typeof result.current;

    const checks: [
      Equal<Shapes[0], TagRows | undefined>,
      Equal<Shapes[1], TagRows[number] | undefined>,
      Equal<Shapes[2], number | undefined>,
      Equal<Shapes[3], TagRows | undefined>,
    ] = [true, true, true, true];
    expect(checks).toEqual([true, true, true, true]);
    await waitFor(() => expect(result.current[2]).toBe(1));
    expect(result.current).toEqual([[{ id: "t1", name: "a" }], undefined, 1, [{ id: "t1", name: "a" }]]);
  });

  it("skipped hooks keep separate cache entries, so one's initial data never reaches another", () => {
    const { result } = renderHook(
      () => [useApiQuery<string[]>(skipToken, { initialData: ["seeded"] }), useApiQuery<number>(skipToken)] as const,
      { wrapper }
    );

    expect(result.current[0].data).toEqual(["seeded"]);
    expect(result.current[1].data).toBeUndefined();
  });

  it("a waiting query keeps one skipped cache entry across rerenders", () => {
    const { rerender } = renderHook(() => useApiQuery(api.organization("o").tag(undefined).select("name")), {
      wrapper,
    });
    rerender();
    rerender();

    expect(client.getQueryCache().findAll({ queryKey: ["api-query", "skipped"] })).toHaveLength(1);
  });

  it("refetch on a waiting query leaves the hook pending and idle, without an error", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const { result } = renderHook(() => useApiQuery(api.organization("o").tag(undefined).select("name")), {
      wrapper,
    });

    const refetched = await act(() => result.current.refetch());

    expect(refetched.isError).toBe(true);
    expect(result.current).toMatchObject({ isPending: true, isLoading: false, fetchStatus: "idle", error: null });
    expect(get).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("pending then data", async () => {
    get.mockResolvedValue(axiosResponse({ data: tagList("t1", "a") }));

    const { result } = renderHook(() => useApiQuery(tags()), { wrapper });

    expect(result.current.isPending).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual([{ id: "t1", name: "a" }]));
  });

  it("pending then error, without throwing from render", async () => {
    get.mockResolvedValue(axiosResponse({ data: "<html>" }));

    const { result } = renderHook(() => useApiQuery(tags()), { wrapper });

    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.data).toBeUndefined();
  });

  it("the signal reaches the request and unmount aborts it", async () => {
    let signal: AbortSignal | undefined;
    get.mockImplementation((_url, config) => {
      const requestSignal = config?.signal;
      signal = requestSignal instanceof AbortSignal ? requestSignal : undefined;
      return new Promise(() => {});
    });

    const { unmount } = renderHook(() => useApiQuery(tags()), { wrapper });
    await waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    unmount();

    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("a new key aborts the request it replaced", async () => {
    const signals: Record<string, AbortSignal> = {};
    const answers: Record<string, () => void> = {};
    get.mockImplementation((url, config) => {
      const organizationId = String(url).split("/")[1];
      const requestSignal = config?.signal;
      if (requestSignal instanceof AbortSignal) {
        signals[organizationId] = requestSignal;
      }
      return new Promise((resolve) => {
        answers[organizationId] = () =>
          resolve(axiosResponse({ data: tagList(`${organizationId}-t`, organizationId) }));
      });
    });

    const { result, rerender } = renderHook(({ org }) => useApiQuery(tags(org)), {
      wrapper,
      initialProps: { org: "o" },
    });
    await waitFor(() => expect(signals.o).toBeDefined());
    rerender({ org: "o2" });
    await waitFor(() => expect(signals.o2).toBeDefined());

    expect(signals.o.aborted).toBe(true);
    await act(async () => answers.o2());
    await waitFor(() => expect(result.current.data).toEqual([{ id: "o2-t", name: "o2" }]));
    await act(async () => answers.o());
    expect(result.current.data).toEqual([{ id: "o2-t", name: "o2" }]);
  });

  it.each<[string, string | null | undefined]>([
    ["undefined", undefined],
    ["null", null],
    ["empty", ""],
  ])("a query with a %s id waits, idle and error-free, until a render supplies the id", async (_, missing) => {
    get.mockResolvedValue(axiosResponse({ data: tagItem("t1", "a") }));

    const { result, rerender } = renderHook(
      ({ id }: { id: string | null | undefined }) => useApiQuery(api.organization("o").tag(id).select("name")),
      { wrapper, initialProps: { id: missing } }
    );

    expect(result.current.fetchStatus).toBe("idle");
    expect(result.current.isError).toBe(false);
    expect(get).not.toHaveBeenCalled();
    rerender({ id: "t1" });
    await waitFor(() => expect(result.current.data).toEqual({ id: "t1", name: "a" }));
  });

  it("skipToken waits until state supplies the id, then loads", async () => {
    get.mockResolvedValue(axiosResponse({ data: tagItem("t1", "a") }));

    const { result, rerender } = renderHook(
      ({ id }: { id?: string }) => useApiQuery(id ? api.organization("o").tag(id).select("name") : skipToken),
      { wrapper, initialProps: {} }
    );

    expect(result.current.fetchStatus).toBe("idle");
    expect(get).not.toHaveBeenCalled();
    rerender({ id: "t1" });
    await waitFor(() => expect(result.current.data).toEqual({ id: "t1", name: "a" }));
  });

  it("rerenders with a rebuilt query make one request", async () => {
    get.mockResolvedValue(axiosResponse({ data: tagList("t1", "a") }));

    const { result, rerender } = renderHook(() => useApiQuery(tags()), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    rerender();
    rerender();
    rerender();
    await act(async () => {});

    expect(get).toHaveBeenCalledTimes(1);
  });

  // A query object caches its own GET, so the hook must send a fresh one per fetch or invalidation would reuse it.
  it("invalidation sends a fresh GET even when the same query object is held across renders", async () => {
    get.mockResolvedValue(axiosResponse({ data: tagList("t1", "a") }));
    const held = tags();

    const { result } = renderHook(() => useApiQuery(held), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(() => client.invalidateQueries({ queryKey: held.key() }));

    expect(get).toHaveBeenCalledTimes(2);
  });

  it("two hooks with equal queries share one request", async () => {
    get.mockResolvedValue(axiosResponse({ data: tagList("t1", "a") }));

    const { result } = renderHook(() => [useApiQuery(tags()), useApiQuery(tags())], { wrapper });

    await waitFor(() => expect(result.current.every((query) => query.isSuccess)).toBe(true));
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("invalidating a list path refetches its list and item queries, not a sibling type", async () => {
    const bodyFor = (path: string) => {
      if (path === "organization/o/tag/t1") {
        return tagItem("t1", "a");
      }
      if (path === "organization/o/template") {
        return { data: [] };
      }
      return tagList("t1", "a");
    };
    get.mockImplementation((url) => Promise.resolve(axiosResponse({ data: bodyFor(pathOf(url)) })));

    const { result } = renderHook(
      () => [
        useApiQuery(tags()),
        useApiQuery(api.organization("o").tag("t1").select("name")),
        useApiQuery(api.organization("o").template().select("name")),
      ],
      { wrapper }
    );
    await waitFor(() => expect(result.current.every((query) => query.isSuccess)).toBe(true));
    await act(() => client.invalidateQueries({ queryKey: api.organization("o").tag().key() }));

    expect(requestsTo("organization/o/tag")).toBe(2);
    expect(requestsTo("organization/o/tag/t1")).toBe(2);
    expect(requestsTo("organization/o/template")).toBe(1);
  });
});
