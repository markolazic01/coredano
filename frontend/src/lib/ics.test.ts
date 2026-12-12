import { describe, expect, it } from "vitest";
import { repayIcs } from "./ics";

describe("repay window calendar file", () => {
  it("is one VEVENT spanning the window, with an alarm, CRLF lines", () => {
    const ics = repayIcs({
      uid: "abc",
      from: Date.parse("2027-03-03T12:00:00Z"),
      to: Date.parse("2027-03-10T12:00:00Z"),
      title: "Repay 500 tUSDC",
      description: "a; b, c",
      now: Date.parse("2026-12-11T00:00:00Z"),
    });
    expect(ics).toContain("DTSTART:20270303T120000Z\r\n");
    expect(ics).toContain("DTEND:20270310T120000Z\r\n");
    expect(ics).toContain("SUMMARY:Repay 500 tUSDC\r\n");
    expect(ics).toContain("DESCRIPTION:a\\; b\\, c\r\n");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("BEGIN:VALARM");
  });
});
