import type { AxiosAdapter } from "axios";
import axiosInstance, { axiosGraphQL, axiosGraphQLAuxiliary } from "@/config/axiosConfig";
import { getBackendError, setBackendError } from "@/modules/api/backendStatus";
import { getGlobalBackendErrorActivations, resetRequestMetrics } from "@/modules/api/requestMetrics";
import { findWaitingRuns } from "../bulkWorkspaceActions";
import { listCollectionsForProject, listProjectPolicySets } from "../projectConfigService";
import { getDeletePreflight } from "../projectDeleteService";
import {
  getDelivery,
  getProjectIndexCounts,
  getUnassignedSummary,
  listAttentionWorkspaces,
  listProjectSummaries,
} from "../projectSummaryService";
import { getWorkspaceVariableData } from "../projectVariablesService";

jest.mock("@/config/authConfig", () => ({ mgr: { removeUser: jest.fn() } }));
const mockToken = jest.fn<{ access_token: string } | null, []>();
jest.mock("@/config/authUser", () => ({ __esModule: true, default: () => mockToken() }));

const rejectWith =
  (status: number): AxiosAdapter =>
  (config) =>
    Promise.reject({
      isAxiosError: true,
      config,
      response: { status, data: {}, statusText: "", headers: {}, config },
      toJSON: () => ({}),
    });

const respondWith =
  (data: unknown): AxiosAdapter =>
  (config) =>
    Promise.resolve({ data, status: 200, statusText: "OK", headers: {}, config });

// Both GraphQL clients answer alike, so only the interceptors of the one a service uses tell the outcomes apart.
const graphqlAnswers = (adapter: AxiosAdapter) => {
  const sent = jest.fn(adapter);
  axiosGraphQL.defaults.adapter = sent;
  axiosGraphQLAuxiliary.defaults.adapter = sent;
  return sent;
};

const UNAVAILABLE = {
  isError: true,
  responseCode: 503,
  error: { statusCode: 503, message: "Failed to request", status: "Internal server error" },
};

const reads: [string, () => Promise<unknown>][] = [
  ["listProjectSummaries", () => listProjectSummaries("org", { sort: "+name", page: 1, pageSize: 24 })],
  ["getProjectIndexCounts", () => getProjectIndexCounts("org", ["devs"])],
  ["getUnassignedSummary", () => getUnassignedSummary("org")],
  ["getDelivery", () => getDelivery("org", "p1")],
  ["listAttentionWorkspaces", () => listAttentionWorkspaces("org", "p1")],
  ["listCollectionsForProject", () => listCollectionsForProject("org", "p1")],
  ["listProjectPolicySets", () => listProjectPolicySets("org", "p1")],
  ["getWorkspaceVariableData", () => getWorkspaceVariableData("org", "ws-1")],
];

describe("projects service reads keep their failures local", () => {
  beforeEach(() => {
    setBackendError(null);
    resetRequestMetrics();
    mockToken.mockReturnValue({ access_token: "token" });
    axiosInstance.defaults.adapter = respondWith({ data: [] });
  });

  it.each(reads)("%s reports a 503 as its own error, not the app-wide backend-error screen", async (_name, read) => {
    graphqlAnswers(rejectWith(503));

    expect(await read()).toEqual(UNAVAILABLE);
    expect(getBackendError()).toBeNull();
    expect(getGlobalBackendErrorActivations()).toEqual({});
  });

  it("rejects the waiting-runs lookup on a 503 without the app-wide screen", async () => {
    graphqlAnswers(rejectWith(503));

    await expect(findWaitingRuns("org", ["w1"])).rejects.toThrow(/^Failed to request$/);
    expect(getBackendError()).toBeNull();
  });

  it("names the failed pre-flight reads on a 503 without the app-wide screen", async () => {
    graphqlAnswers(rejectWith(503));

    expect((await getDeletePreflight("org", "p1")).failed).toEqual(["policy sets", "variable collections"]);
    expect(getBackendError()).toBeNull();
  });

  it("does not clear a genuine outage when its own read succeeds", async () => {
    setBackendError(503);
    graphqlAnswers(respondWith({ data: { organization: { edges: [] } } }));

    const result = await listProjectSummaries("org", { sort: "+name", page: 1, pageSize: 24 });

    expect(result.isError).toBe(false);
    expect(getBackendError()).toBe(503);
  });

  it("sends nothing without a token and answers as apiPost did", async () => {
    mockToken.mockReturnValue(null);
    const sent = graphqlAnswers(respondWith({ data: { organization: { edges: [] } } }));

    const result = await listProjectSummaries("org", { sort: "+name", page: 1, pageSize: 24 });

    expect(result).toEqual({ isError: true, responseCode: 404, error: { status: "Unauthorized", statusCode: 401 } });
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends the token with the request", async () => {
    const sent = graphqlAnswers(respondWith({ data: { organization: { edges: [] } } }));

    await listProjectSummaries("org", { sort: "+name", page: 1, pageSize: 24 });

    expect(sent.mock.lastCall?.[0].headers.Authorization).toBe("Bearer token");
  });
});
