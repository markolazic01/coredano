import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError } from "../src/http/errors.js";
import { parseInput } from "../src/http/validate.js";

const schema = z.object({ n: z.coerce.number().int().min(1) });

describe("parseInput", () => {
  it("returns the parsed value", () => {
    expect(parseInput(schema, { n: "3" })).toEqual({ n: 3 });
  });

  it("throws a 400 bad_request naming the field", () => {
    try {
      parseInput(schema, { n: "0" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ status: 400, code: "bad_request" });
      expect((err as ApiError).message).toMatch(/^n: /);
    }
  });

  it("reports a top-level failure without a path", () => {
    expect(() => parseInput(schema, "nope")).toThrow(ApiError);
  });
});
