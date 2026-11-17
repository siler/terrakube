import { useMutation, useQueryClient } from "@tanstack/react-query";
import axiosInstance from "@/config/axiosConfig";
import { api, fields } from "@/domain/generated/apiPaths";
import type { Row } from "@/domain/api/fieldSelection";
import { isReady, type MaybeId } from "@/domain/api/jsonApiReads";
import { useApiQuery } from "@/modules/api/apiQuery";

// The permission summary lists what a custom role grants, so every right it can name is selected.
const TEAM_FIELDS = fields.team(
  "name",
  "role",
  "manageWorkspace",
  "manageState",
  "manageModule",
  "manageProvider",
  "manageTemplate",
  "manageVcs",
  "manageCollection",
  "managePolicies",
  "planJob",
  "approveJob",
  "destroyJob"
);

/** An organization team as the settings table lists it. */
export type TeamRow = Row<typeof TEAM_FIELDS>;

/** Reads an organization's teams; waits while `organizationId` is still loading. */
export function useTeams(organizationId: MaybeId) {
  return useApiQuery(api.organization(organizationId).team().select(TEAM_FIELDS));
}

/** Refetches every read of the team list; call it after a team was created or edited outside these hooks. */
export function useInvalidateTeams(organizationId: MaybeId) {
  const queryClient = useQueryClient();
  return async () => {
    const teams = api.organization(organizationId).team();
    if (isReady(teams)) {
      await queryClient.invalidateQueries({ queryKey: teams.key() });
    }
  };
}

type DeleteTeamCallbacks = {
  onSuccess?: () => void;
  onError?: (error: Error) => void;
};

/**
 * Deletes a team and refetches the list. Report the outcome through `callbacks`, not through the options of
 * `mutate()`: the editor navigates to the list right after asking for a delete, which unmounts the page, and
 * `mutate()` callbacks are skipped once their component is gone. These run either way.
 */
export function useDeleteTeam(organizationId: string, callbacks: DeleteTeamCallbacks = {}) {
  const invalidateTeams = useInvalidateTeams(organizationId);
  return useMutation({
    mutationFn: (teamId: string) => axiosInstance.delete(`organization/${organizationId}/team/${teamId}`),
    onSuccess: () => {
      callbacks.onSuccess?.();
      return invalidateTeams();
    },
    onError: callbacks.onError,
  });
}
