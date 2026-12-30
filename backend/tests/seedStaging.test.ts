import { describe, it, expect, vi } from "vitest";
import { runStagingSeedIfEnabled } from "../src/scripts/seed-staging";

describe("runStagingSeedIfEnabled", () => {
  it("skips seeding when SEED_STAGING_DATA is unset or false", async () => {
    const seedFn = vi.fn().mockResolvedValue(undefined);

    expect(await runStagingSeedIfEnabled({}, seedFn)).toBe(false);
    expect(await runStagingSeedIfEnabled({ SEED_STAGING_DATA: "false" }, seedFn)).toBe(false);
    expect(seedFn).not.toHaveBeenCalled();
  });

  it("executes seedFn when SEED_STAGING_DATA is 'true'", async () => {
    const seedFn = vi.fn().mockResolvedValue(undefined);

    expect(await runStagingSeedIfEnabled({ SEED_STAGING_DATA: "true" }, seedFn)).toBe(true);
    expect(seedFn).toHaveBeenCalledTimes(1);
  });
});
