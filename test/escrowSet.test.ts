import { describe, expect, test } from "vitest";

import {
  configuredEscrowAddresses,
  directoryValue,
  escrowIsWatched,
  escrowStatusUpdates,
  rememberedEscrowAddresses,
} from "../src/infinifi/escrowSet.js";

const A = "0x7912eaff92b2f5bc64cdd21c76d79ffc12ea855e";
const B = "0x88026cd3a7f9ea4232db0bc77daeeede3e79c927";
const C = "0x868c82b7baa3675f9da1404510db60c1f6a7741a";

describe("InfiniFi escrow membership", () => {
  test("configured snapshot addresses are normalized and deduped", () => {
    const raw = JSON.stringify([A.toUpperCase().replace("0X", "0x"), A]);
    expect(configuredEscrowAddresses(raw)).toEqual([A]);
    expect(configuredEscrowAddresses(undefined)).toEqual([]);
    expect(configuredEscrowAddresses("[]")).toEqual([]);
    expect(() => configuredEscrowAddresses("not-json")).toThrow(/JSON array/);
  });

  test("a removal turns a known escrow off and a new one on", () => {
    const updates = escrowStatusUpdates([A, B], [A, C]);
    expect(updates).toEqual([
      { id: A, active: true },
      { id: C, active: true },
      { id: B, active: false },
    ]);
    expect(directoryValue(updates.map((update) => update.id))).toBe(JSON.stringify([A, B, C].sort()));
  });

  test("remembered addresses survive to the next membership update", () => {
    const first = escrowStatusUpdates([A], [A, C]);
    const second = escrowStatusUpdates(
      [
        ...configuredEscrowAddresses(JSON.stringify([A])),
        ...rememberedEscrowAddresses(directoryValue(first.map((row) => row.id))),
      ],
      [A],
    );
    expect(second).toEqual([
      { id: A, active: true },
      { id: C, active: false },
    ]);
  });

  test("an unwritten status row stays watched and an inactive row does not", () => {
    expect(escrowIsWatched(undefined)).toBe(true);
    expect(escrowIsWatched({ active: true })).toBe(true);
    expect(escrowIsWatched({ active: false })).toBe(false);
  });
});
