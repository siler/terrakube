/** Rewrites `/workspaces/<id>/...` to the same path under the workspace's organization. */
export const organizationWorkspacePath = (pathname: string, organizationId: string): string =>
  pathname.replace(/^\/workspaces\//, `/organizations/${organizationId}/workspaces/`);
