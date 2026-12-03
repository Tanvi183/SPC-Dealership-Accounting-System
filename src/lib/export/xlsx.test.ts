import { describe, expect, it } from "vitest";
import { buildXlsx, crc32 } from "./xlsx";

describe("xlsx writer", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789")).toString(16)).toBe("cbf43926");
  });

  it("builds a zip with the workbook parts and escapes text", () => {
    const bytes = buildXlsx([{ name: "Sales/Q4", rows: [["Name", "Total"], ["A & B <x>", 12.5], ["=HYPERLINK(1)", -3]] }]);
    expect(bytes[0]).toBe(0x50); // "PK"
    expect(bytes[1]).toBe(0x4b);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("xl/workbook.xml");
    expect(text).toContain("A &amp; B &lt;x&gt;");
    expect(text).toContain("'=HYPERLINK(1)"); // formula injection neutralised
    expect(text).toContain("<v>-3</v>"); // plain negative numbers stay numbers
    expect(text).toContain('name="Sales Q4"');
  });
});
