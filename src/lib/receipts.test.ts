import { describe, expect, it } from "vitest";
import { RECEIPT_PATH, sniffReceiptType } from "./receipts";

const pad = (b: number[]) => Uint8Array.from([...b, ...new Array(16).fill(0)]);

describe("receipts", () => {
  it("detects allowed types by content", () => {
    expect(sniffReceiptType(pad([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(sniffReceiptType(pad([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(sniffReceiptType(pad([0x25, 0x50, 0x44, 0x46]))).toBe("application/pdf");
    expect(sniffReceiptType(pad([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
  });
  it("rejects everything else", () => {
    expect(sniffReceiptType(pad([0x3c, 0x73, 0x76, 0x67]))).toBeNull();
    expect(sniffReceiptType(new Uint8Array(3))).toBeNull();
  });
  it("accepts only internal receipt paths", () => {
    expect(RECEIPT_PATH.test("/api/receipts/cm123abc")).toBe(true);
    expect(RECEIPT_PATH.test("/api/receipts/../x")).toBe(false);
  });
});
