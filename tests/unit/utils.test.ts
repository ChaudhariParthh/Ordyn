import { describe, expect, it } from "vitest";
import { cn } from "../../src/lib/utils";

describe("class name utility", () => {
  it("merges conflicting Tailwind utilities", () => {
    expect(cn("p-2", false, "p-4")).toBe("p-4");
  });
});
