// "Add to calendar": a one-event .ics for a loan's repay window (UX_SPEC.md section 4).

const stamp = (ms: number) => {
  // eslint-disable-next-line local/use-format -- an RFC 5545 stamp is a file format, not display
  const iso = new Date(ms).toISOString();
  return iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
};

const esc = (s: string) =>
  s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");

export function repayIcs(input: {
  uid: string;
  from: number;
  to: number;
  title: string;
  description: string;
  now: number;
}): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//YieldLoan//Repay window//EN",
    "BEGIN:VEVENT",
    `UID:${esc(input.uid)}@yieldloan`,
    `DTSTAMP:${stamp(input.now)}`,
    `DTSTART:${stamp(input.from)}`,
    `DTEND:${stamp(input.to)}`,
    `SUMMARY:${esc(input.title)}`,
    `DESCRIPTION:${esc(input.description)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT0M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${esc(input.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
