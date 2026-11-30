import { useEffect, useState } from "react";
import axiosInstance from "../../config/axiosConfig";
import { isRecord, isUnknownArray, stringOrUndefined } from "@/modules/utils/typeGuards";

export interface ProjectPermissionSet {
  manageProject: boolean;
  manageWorkspace: boolean;
  manageState: boolean;
  manageJob: boolean;
  planJob: boolean;
  approveJob: boolean;
  managePolicies: boolean;
  // Which teams grant the access, and the highest role among them.
  grantedThrough: string[];
  accessLevel?: string;
}

const none: ProjectPermissionSet = {
  manageProject: false,
  manageWorkspace: false,
  manageState: false,
  manageJob: false,
  planJob: false,
  approveJob: false,
  managePolicies: false,
  grantedThrough: [],
};

const flag = (value: unknown) => value === true;

/** Reads the PermissionSet body; anything missing or malformed is denied. */
export const parseProjectPermissions = (body: unknown): ProjectPermissionSet => {
  const data = isRecord(body) ? body : {};
  return {
    manageProject: flag(data.manageProject),
    manageWorkspace: flag(data.manageWorkspace),
    manageState: flag(data.manageState),
    manageJob: flag(data.manageJob),
    planJob: flag(data.planJob),
    approveJob: flag(data.approveJob),
    managePolicies: flag(data.managePolicies),
    grantedThrough: isUnknownArray(data.grantedThrough)
      ? data.grantedThrough.filter((team): team is string => typeof team === "string")
      : [],
    accessLevel: stringOrUndefined(data.accessLevel),
  };
};

/**
 * The current user's effective permissions on one project (organization team plus project access), resolved by
 * the API. Everything is false until loaded and on error, so the UI stays read-only.
 */
export function useProjectPermissions(orgId?: string, projectId?: string) {
  const [permissions, setPermissions] = useState<ProjectPermissionSet>(none);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orgId || !projectId) {
      setPermissions(none);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setPermissions(none);
    setLoading(true);
    const url = `${
      new URL(window._env_.REACT_APP_TERRAKUBE_API_URL).origin
    }/access-token/v1/teams/permissions/organization/${orgId}/project/${projectId}`;
    axiosInstance
      .get<unknown>(url)
      .then((response) => {
        if (cancelled) return;
        setPermissions(parseProjectPermissions(response.data));
      })
      .catch(() => {
        // Keep the read-only defaults.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, projectId]);

  return { permissions, loading };
}
