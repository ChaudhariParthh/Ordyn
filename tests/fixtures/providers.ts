// These deterministic adapters are imported exclusively by tests.
export type FixtureAssessment = {
  classification: "in_scope" | "potentially_out_of_scope" | "uncertain";
  evidenceIds: string[];
  reasoning: string;
};

export class FixtureAi {
  constructor(private readonly responses: ReadonlyMap<string, FixtureAssessment>) {}

  async analyze(requestId: string): Promise<FixtureAssessment> {
    const response = this.responses.get(requestId);
    if (!response) throw new Error("Fixture AI unavailable");
    return structuredClone(response);
  }
}

export type FixtureSubscription = {
  id: string;
  status: "active" | "past_due" | "cancelled";
  currency: "INR" | "USD";
};

export class FixtureBilling {
  constructor(private readonly subscriptions: ReadonlyMap<string, FixtureSubscription>) {}

  async retrieve(subscriptionId: string): Promise<FixtureSubscription> {
    const subscription = this.subscriptions.get(subscriptionId);
    if (!subscription) throw new Error("Fixture billing unavailable");
    return structuredClone(subscription);
  }
}

export class FixturePrivateStorage {
  private readonly objects = new Map<string, Uint8Array>();

  async put(organizationId: string, objectId: string, bytes: Uint8Array) {
    const key = JSON.stringify([organizationId, objectId]);
    if (this.objects.has(key)) throw new Error("Fixture object already exists");
    this.objects.set(key, bytes.slice());
  }

  async get(organizationId: string, objectId: string) {
    const bytes = this.objects.get(JSON.stringify([organizationId, objectId]));
    if (!bytes) throw new Error("Fixture object unavailable");
    return bytes.slice();
  }

  async delete(organizationId: string, objectId: string) {
    this.objects.delete(JSON.stringify([organizationId, objectId]));
  }
}
