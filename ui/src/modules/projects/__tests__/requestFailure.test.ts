import { failureMessage, failureReason } from "../requestFailure";

describe("requestFailure", () => {
  describe("failureMessage", () => {
    it("returns the error's own message", () => {
      expect(failureMessage(new Error("Request failed with status code 403"))).toBe(
        "Request failed with status code 403"
      );
    });

    it("ignores a JSON:API detail even when one is present", () => {
      const error = {
        message: "Request failed with status code 403",
        response: { data: { errors: [{ detail: "You do not have permission" }] } },
      };
      expect(failureMessage(error)).toBe("Request failed with status code 403");
    });

    it("returns undefined for a non-error rejection", () => {
      expect(failureMessage("boom")).toBeUndefined();
      expect(failureMessage(undefined)).toBeUndefined();
    });
  });

  describe("failureReason", () => {
    it("prefers the first JSON:API detail over the error message", () => {
      const error = {
        message: "Request failed with status code 403",
        response: { data: { errors: [{ detail: "You do not have permission" }] } },
      };
      expect(failureReason(error)).toBe("You do not have permission");
    });
  });
});
