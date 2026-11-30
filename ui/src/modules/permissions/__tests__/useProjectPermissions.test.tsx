import { renderHook, waitFor } from "@testing-library/react";
import { useProjectPermissions } from "../useProjectPermissions";

const mockGet = jest.fn<Promise<{ data: unknown }>, [url: string]>();
jest.mock("../../../config/axiosConfig", () => ({
  __esModule: true,
  default: { get: (url: string) => mockGet(url) },
}));

const PROJECT_ACCESS = "https://api.example.com/access-token/v1/teams/permissions/organization/org-1/project/project-1";

describe("useProjectPermissions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window._env_ = { ...window._env_, REACT_APP_TERRAKUBE_API_URL: "https://api.example.com/api/v1" };
  });

  it("loads the effective permissions for the project", async () => {
    mockGet.mockResolvedValue({ data: { manageProject: true, planJob: true } });

    const { result } = renderHook(() => useProjectPermissions("org-1", "project-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockGet).toHaveBeenCalledWith(PROJECT_ACCESS);
    expect(result.current.permissions).toMatchObject({ manageProject: true, planJob: true, manageWorkspace: false });
  });

  it("reads a project-only user's permissions from the project permissions endpoint", async () => {
    mockGet.mockImplementation((url) =>
      Promise.resolve(
        url === PROJECT_ACCESS
          ? {
              data: {
                manageProject: false,
                manageWorkspace: true,
                manageState: false,
                manageJob: true,
                planJob: true,
                approveJob: false,
                managePolicies: false,
                grantedThrough: ["payments-devs"],
                accessLevel: "write",
              },
            }
          : { data: { data: [] } }
      )
    );

    const { result } = renderHook(() => useProjectPermissions("org-1", "project-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockGet.mock.calls).toEqual([[PROJECT_ACCESS]]);
    expect(result.current.permissions).toEqual({
      manageProject: false,
      manageWorkspace: true,
      manageState: false,
      manageJob: true,
      planJob: true,
      approveJob: false,
      managePolicies: false,
      grantedThrough: ["payments-devs"],
      accessLevel: "write",
    });
  });

  it("denies everything and leaves the role out for an empty answer", async () => {
    mockGet.mockResolvedValue({ data: null });

    const { result } = renderHook(() => useProjectPermissions("org-1", "project-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.permissions).toEqual({
      manageProject: false,
      manageWorkspace: false,
      manageState: false,
      manageJob: false,
      planJob: false,
      approveJob: false,
      managePolicies: false,
      grantedThrough: [],
      accessLevel: undefined,
    });
  });

  it("stays read-only when the request fails", async () => {
    mockGet.mockRejectedValue(new Error("404"));

    const { result } = renderHook(() => useProjectPermissions("org-1", "project-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.permissions.manageProject).toBe(false);
  });

  it("does not call the API without a project", async () => {
    const { result } = renderHook(() => useProjectPermissions("org-1", undefined));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockGet).not.toHaveBeenCalled();
  });
});
