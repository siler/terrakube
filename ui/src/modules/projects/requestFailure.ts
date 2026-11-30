import { isRecord } from "@/modules/utils/typeGuards";

const responseOf = (error: unknown): Record<string, unknown> | undefined =>
  isRecord(error) && isRecord(error.response) ? error.response : undefined;

/** The HTTP status of a rejected request, when the rejection carries a response. */
export const failureStatus = (error: unknown): unknown => responseOf(error)?.status;

/**
 * The message to show in a toast. Unlike failureReason this ignores the JSON:API detail: the services reject with
 * axios-like errors, and the message on the error itself is what these toasts have always shown.
 */
export const failureMessage = (error: unknown): string | undefined =>
  isRecord(error) && typeof error.message === "string" ? error.message : undefined;

/** Why a request failed: the first JSON:API error's detail, else the error's own message. */
export const failureReason = (error: unknown): string | undefined => {
  const data = responseOf(error)?.data;
  const errors: unknown = isRecord(data) ? data.errors : undefined;
  const first: unknown = Array.isArray(errors) ? errors[0] : undefined;
  if (isRecord(first) && typeof first.detail === "string") {
    return first.detail;
  }
  return isRecord(error) && typeof error.message === "string" ? error.message : undefined;
};
