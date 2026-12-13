import { YieldLoanError } from "../errors.js";

/** The YieldLoanError a builder or read refuses with; anything else (or no refusal) fails. */
export async function refused(promise: Promise<unknown>): Promise<YieldLoanError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof YieldLoanError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}
