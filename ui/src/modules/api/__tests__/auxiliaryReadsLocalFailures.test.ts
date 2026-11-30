import type { AxiosAdapter } from "axios";
import { axiosGraphQL, axiosGraphQLAuxiliary } from "@/config/axiosConfig";
import { getBackendError, setBackendError } from "@/modules/api/backendStatus";
import { getGlobalBackendErrorActivations, resetRequestMetrics } from "@/modules/api/requestMetrics";
import { loadInbox, loadInboxCounts, loadInboxPage } from "@/modules/inbox/inboxService";
import {
  findProjectByName,
  findWorkspaceByName,
  listOrganizationNames,
  searchOrganization,
} from "@/modules/navigation/navigationService";
import { loadOrgOverview } from "@/modules/organizations/overview/orgOverviewService";
import { listDriftChecks } from "@/modules/workspaces/driftService";
import { listRunPolicyResults } from "@/modules/workspaces/runPolicyService";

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

const EMPTY = { data: { organization: { edges: [] } } };
const org = { id: "org", name: "JXP" };

// Each read that apiPost used to send, and what it does with a failure: these throw the request's message.
const rejectingReads: [string, () => Promise<unknown>][] = [
  ["loadInboxPage", () => loadInboxPage(org, { kind: "failed", page: 1, pageSize: 25 })],
  ["loadInboxCounts", () => loadInboxCounts(org)],
  ["listOrganizationNames", () => listOrganizationNames()],
  ["findWorkspaceByName", () => findWorkspaceByName("org", "x")],
  ["findProjectByName", () => findProjectByName("org", "x")],
  ["searchOrganization", () => searchOrganization("org", "x")],
  ["loadOrgOverview", () => loadOrgOverview("org")],
  ["listRunPolicyResults", () => listRunPolicyResults("org", "ws-1")],
];

describe("reads that apiPost sent keep their failures local", () => {
  beforeEach(() => {
    setBackendError(null);
    resetRequestMetrics();
    mockToken.mockReturnValue({ access_token: "token" });
  });

  it.each(rejectingReads)("%s rejects on a 503 without the app-wide backend-error screen", async (_name, read) => {
    graphqlAnswers(rejectWith(503));

    await expect(read()).rejects.toThrow(/^Failed to request$/);
    expect(getBackendError()).toBeNull();
    expect(getGlobalBackendErrorActivations()).toEqual({});
  });

  it("names the inbox organization it could not read on a 503 without the app-wide screen", async () => {
    graphqlAnswers(rejectWith(503));

    expect((await loadInbox([org])).failedOrganizations).toEqual(["JXP"]);
    expect(getBackendError()).toBeNull();
    expect(getGlobalBackendErrorActivations()).toEqual({});
  });

  it.each(rejectingReads)("%s does not clear a genuine outage when it succeeds", async (_name, read) => {
    setBackendError(503);
    graphqlAnswers(respondWith(EMPTY));

    await read();

    expect(getBackendError()).toBe(503);
  });

  it.each(rejectingReads)("%s sends nothing without a token and fails as apiPost did", async (_name, read) => {
    mockToken.mockReturnValue(null);
    const sent = graphqlAnswers(respondWith(EMPTY));

    await expect(read()).rejects.toThrow(/^The request failed$/);
    expect(sent).not.toHaveBeenCalled();
  });

  it.each(rejectingReads)("%s sends the token with the request", async (_name, read) => {
    const sent = graphqlAnswers(respondWith(EMPTY));

    await read();

    expect(sent.mock.lastCall?.[0].headers.Authorization).toBe("Bearer token");
  });
});

describe("drift checks, read as apiPost answered, keep their failures local", () => {
  beforeEach(() => {
    setBackendError(null);
    resetRequestMetrics();
    mockToken.mockReturnValue({ access_token: "token" });
  });

  it("reports a 503 as its own error, not the app-wide backend-error screen", async () => {
    graphqlAnswers(rejectWith(503));

    expect(await listDriftChecks("org", "ws-1")).toEqual({
      isError: true,
      responseCode: 503,
      error: { statusCode: 503, message: "Failed to request", status: "Internal server error" },
    });
    expect(getBackendError()).toBeNull();
    expect(getGlobalBackendErrorActivations()).toEqual({});
  });

  it("does not clear a genuine outage when it succeeds", async () => {
    setBackendError(503);
    graphqlAnswers(respondWith(EMPTY));

    expect((await listDriftChecks("org", "ws-1")).isError).toBe(false);
    expect(getBackendError()).toBe(503);
  });

  it("sends nothing without a token and answers as apiPost did", async () => {
    mockToken.mockReturnValue(null);
    const sent = graphqlAnswers(respondWith(EMPTY));

    expect(await listDriftChecks("org", "ws-1")).toEqual({
      isError: true,
      responseCode: 404,
      error: { status: "Unauthorized", statusCode: 401 },
    });
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends the token with the request", async () => {
    const sent = graphqlAnswers(respondWith(EMPTY));

    await listDriftChecks("org", "ws-1");

    expect(sent.mock.lastCall?.[0].headers.Authorization).toBe("Bearer token");
  });
});
