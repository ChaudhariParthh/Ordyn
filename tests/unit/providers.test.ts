import { describe, expect, it } from "vitest";
import { FixtureAi, FixtureBilling, FixturePrivateStorage } from "../fixtures/providers";

describe("local provider fixtures", () => {
  it("returns independent AI fixtures and rejects missing responses", async () => {
    const ai = new FixtureAi(new Map([["request", {
      classification: "potentially_out_of_scope",
      evidenceIds: ["scope-example"],
      reasoning: "Synthetic additional deliverable",
    }]]));
    const result = await ai.analyze("request");
    result.evidenceIds.push("unexpected");
    expect((await ai.analyze("request")).evidenceIds).toEqual(["scope-example"]);
    await expect(ai.analyze("missing")).rejects.toThrow("unavailable");
  });

  it("retrieves simulated subscription state without any payment", async () => {
    const billing = new FixtureBilling(new Map([["fixture-sub", {
      id: "fixture-sub", status: "past_due", currency: "INR",
    }]]));
    expect(await billing.retrieve("fixture-sub")).toMatchObject({ status: "past_due" });
    await expect(billing.retrieve("unknown")).rejects.toThrow("unavailable");
  });

  it("isolates private fixture objects by organization and preserves bytes", async () => {
    const storage = new FixturePrivateStorage();
    const bytes = Uint8Array.of(1, 2);
    await storage.put("org-a", "object", bytes);
    bytes[0] = 9;
    await expect(storage.get("org-b", "object")).rejects.toThrow("unavailable");
    expect(await storage.get("org-a", "object")).toEqual(Uint8Array.of(1, 2));
    await expect(storage.put("org-a", "object", bytes)).rejects.toThrow("already exists");
    await storage.delete("org-a", "object");
    await expect(storage.get("org-a", "object")).rejects.toThrow("unavailable");
  });
});
