import { describe, expect, it } from "vitest";
import {
  businessDateRange,
  businessDayStart,
  businessMonthRange,
  getTimeZoneOffsetMs,
  isValidDateKey,
  isValidMonthKey,
  isValidTimeZone,
  toBusinessDateKey,
  toBusinessMonthKey,
  toBusinessYear,
} from "./business-time";
import { formatDate, formatDateTime } from "./format";

describe("Business time zone (Asia/Dhaka, UTC+6)", () => {
  it("puts a 02:00 Dhaka sale on 1 March into March, not February (UTC would say 28 Feb)", () => {
    const saleAt = new Date("2026-02-28T20:00:00.000Z"); // 02:00 on 1 March in Dhaka
    expect(saleAt.getUTCMonth()).toBe(1); // February in UTC — the old, wrong answer
    expect(toBusinessDateKey(saleAt)).toBe("2026-03-01");
    expect(toBusinessMonthKey(saleAt)).toBe("2026-03");
  });

  it("puts 23:59 Dhaka on 31 March into March and 00:00 on 1 April into April", () => {
    expect(toBusinessMonthKey(new Date("2026-03-31T17:59:59.000Z"))).toBe("2026-03");
    expect(toBusinessMonthKey(new Date("2026-03-31T18:00:00.000Z"))).toBe("2026-04");
  });

  it("uses the business year at New Year (for invoice numbering)", () => {
    expect(toBusinessYear(new Date("2026-12-31T18:30:00.000Z"))).toBe(2027);
    expect(toBusinessYear(new Date("2026-12-31T17:30:00.000Z"))).toBe(2026);
  });

  it("converts business-local day and month boundaries to the right UTC instants", () => {
    expect(getTimeZoneOffsetMs(new Date("2026-06-01T00:00:00Z"), "Asia/Dhaka")).toBe(6 * 3600 * 1000);
    expect(businessDayStart("2026-03-01").toISOString()).toBe("2026-02-28T18:00:00.000Z");

    const day = businessDateRange("2026-03-01", "2026-03-31");
    expect(day.start.toISOString()).toBe("2026-02-28T18:00:00.000Z");
    expect(day.endExclusive.toISOString()).toBe("2026-03-31T18:00:00.000Z");

    const month = businessMonthRange("2026-12");
    expect(month.start.toISOString()).toBe("2026-11-30T18:00:00.000Z");
    expect(month.endExclusive.toISOString()).toBe("2026-12-31T18:00:00.000Z");
  });

  it("handles a zone with daylight saving time (23-hour day)", () => {
    // New York springs forward on 8 March 2026: midnight is UTC-5, the next midnight UTC-4
    const r = businessDateRange("2026-03-08", "2026-03-08", "America/New_York");
    expect(r.start.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(r.endExclusive.toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });

  it("validates keys and zones", () => {
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("2028-02-29")).toBe(true);
    expect(isValidDateKey("2026-3-1")).toBe(false);
    expect(isValidMonthKey("2026-13")).toBe(false);
    expect(isValidMonthKey("2026-12")).toBe(true);
    expect(isValidTimeZone("Asia/Dhaka")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(() => businessDayStart("2026-02-30")).toThrow();
  });

  it("formats dates in the business zone regardless of the server's zone", () => {
    const lateEvening = new Date("2026-02-28T20:00:00.000Z");
    expect(formatDate(lateEvening)).toBe("01 Mar 2026");
    expect(formatDateTime(lateEvening)).toContain("02:00");
  });
});
