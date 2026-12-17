import { describe, expect, it } from "vitest";
import { CONTROL_IDS } from "./types";

describe("contract", () => {
  it("lists every hackathon policy exactly once", () => {
    expect(new Set(CONTROL_IDS).size).toBe(CONTROL_IDS.length);
    expect(CONTROL_IDS).toEqual(["INV-1", "OVS-1", "OVS-2", "ACC-3", "CFG-1", "INS-1"]);
  });
});
