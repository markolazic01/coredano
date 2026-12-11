import type { z } from "zod";
import { ApiError } from "./errors.js";

/** Validates untrusted input. Every query and body goes through here (QUALITY.md, security). */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.join(".") ?? "";
    const message =
      where === ""
        ? (issue?.message ?? "invalid input")
        : `${where}: ${issue?.message ?? "invalid"}`;
    throw new ApiError(400, "bad_request", message);
  }
  return result.data;
}
