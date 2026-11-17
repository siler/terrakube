import { act, renderHook } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { User } from "oidc-client-ts";
import getUserFromStorage from "@/config/authUser";
import { axiosAuxiliary } from "@/config/axiosConfig";
import { resetSuperUserCache, useSuperUser } from "../useSuperUser";
import { axiosResponse } from "@/testUtils/fakeAxiosResponse";

jest.mock("@/config/authUser", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/config/axiosConfig", () => ({
  axiosAuxiliary: { get: jest.fn() },
}));
jest.mock("@/config/apiUrls", () => ({
  apiUrl: (path: string) => `https://api.example.com${path}`,
}));

const mockGetUser = jest.mocked(getUserFromStorage);
const mockAuxGet = jest.mocked(axiosAuxiliary.get);

const userWithToken = (accessToken: string) =>
  new User({
    access_token: accessToken,
    token_type: "Bearer",
    profile: { iss: "https://issuer.test", sub: "user-1", aud: "terrakube", exp: 0, iat: 0 },
  });

// Tests settle the request inside act, so React has applied the result before they assert, however slow the runner.
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("useSuperUser", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSuperUserCache();
  });

  it("caches positive superuser result for the same access token", async () => {
    mockGetUser.mockReturnValue(userWithToken("token-1"));
    const request = deferred<AxiosResponse<unknown>>();
    mockAuxGet.mockReturnValueOnce(request.promise);

    const first = renderHook(() => useSuperUser());
    expect(first.result.current.loading).toBe(true);
    await act(async () => request.resolve(axiosResponse({ data: { superUser: true } })));
    expect(first.result.current.loading).toBe(false);
    expect(first.result.current.isSuperUser).toBe(true);
    expect(mockAuxGet).toHaveBeenCalledTimes(1);
    expect(mockAuxGet).toHaveBeenCalledWith("https://api.example.com/access-token/v1/teams/current-teams", {
      auxClass: "permissions",
    });

    const second = renderHook(() => useSuperUser());
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.isSuperUser).toBe(true);
    expect(mockAuxGet).toHaveBeenCalledTimes(1);
  });

  it("does not cache false on transient errors so subsequent mounts retry", async () => {
    mockGetUser.mockReturnValue(userWithToken("token-1"));
    const failing = deferred<AxiosResponse<unknown>>();
    mockAuxGet.mockReturnValueOnce(failing.promise);

    const first = renderHook(() => useSuperUser());
    expect(first.result.current.loading).toBe(true);
    await act(async () => failing.reject(new Error("503 Service Unavailable")));
    expect(first.result.current.loading).toBe(false);
    expect(first.result.current.isSuperUser).toBe(false);
    expect(mockAuxGet).toHaveBeenCalledTimes(1);

    const retry = deferred<AxiosResponse<unknown>>();
    mockAuxGet.mockReturnValueOnce(retry.promise);
    const second = renderHook(() => useSuperUser());
    expect(second.result.current.loading).toBe(true);
    await act(async () => retry.resolve(axiosResponse({ data: { superUser: true } })));
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.isSuperUser).toBe(true);
    expect(mockAuxGet).toHaveBeenCalledTimes(2);
  });

  it("re-queries when the access token changes", async () => {
    mockGetUser.mockReturnValue(userWithToken("token-a"));
    const firstRequest = deferred<AxiosResponse<unknown>>();
    mockAuxGet.mockReturnValueOnce(firstRequest.promise);

    const first = renderHook(() => useSuperUser());
    await act(async () => firstRequest.resolve(axiosResponse({ data: { superUser: false } })));
    expect(first.result.current.loading).toBe(false);
    expect(first.result.current.isSuperUser).toBe(false);

    mockGetUser.mockReturnValue(userWithToken("token-b"));
    const secondRequest = deferred<AxiosResponse<unknown>>();
    mockAuxGet.mockReturnValueOnce(secondRequest.promise);

    const second = renderHook(() => useSuperUser());
    expect(second.result.current.loading).toBe(true);
    await act(async () => secondRequest.resolve(axiosResponse({ data: { superUser: true } })));
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.isSuperUser).toBe(true);
    expect(mockAuxGet).toHaveBeenCalledTimes(2);
  });
});
