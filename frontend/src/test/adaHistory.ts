import { ADA_SOURCE, type AdaHistory, type DayClose } from "../lib/adaHistory";

/** The day of the fixtures' last close: 12 Dec 2026. */
export const TEST_LAST_DAY = 20799;

/** 400 deterministic daily closes ending 12 Dec 2026, last close $0.4500. */
export const TEST_ADA_HISTORY: AdaHistory = {
  source: ADA_SOURCE,
  points: Array.from({ length: 400 }, (_, i): DayClose => {
    const back = 399 - i;
    const close = 0.45 + 0.05 * Math.sin(back / 9) + back * 0.0002;
    return [TEST_LAST_DAY - back, Math.round(close * 10_000) / 10_000];
  }),
};
