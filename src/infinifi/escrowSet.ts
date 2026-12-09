import { getAddress } from "viem";

export const ESCROW_DIRECTORY_ID = "known";

export function normalizeAddress(value: string): string {
  return getAddress(value).toLowerCase();
}

export function configuredEscrowAddresses(raw = process.env.INFINIFI_ESCROW_ADDRESSES): string[] {
  if (raw === undefined || raw.trim() === "" || raw.trim() === "[]") return [];
  return uniqueAddresses(parseAddressJson(raw, "INFINIFI_ESCROW_ADDRESSES must be a JSON array of addresses"));
}

export function rememberedEscrowAddresses(raw: string | undefined): string[] {
  if (raw === undefined || raw === "") return [];
  return uniqueAddresses(parseAddressJson(raw, "InfiniFi escrow directory is corrupt"));
}

export function escrowStatusUpdates(
  known: readonly string[],
  current: readonly string[],
): { id: string; active: boolean }[] {
  const active = new Set(current.map(normalizeAddress));
  const ids = new Set<string>([...known.map(normalizeAddress), ...active]);
  return [...ids].sort().map((id) => ({ id, active: active.has(id) }));
}

export function directoryValue(ids: readonly string[]): string {
  return JSON.stringify([...new Set(ids)].sort());
}

/** A status row that was never written still belongs to the deployment snapshot. */
export function escrowIsWatched(status: { active: boolean } | undefined): boolean {
  return status?.active !== false;
}

function parseAddressJson(raw: string, message: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(message);
  }
  if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== "string")) throw new Error(message);
  return parsed;
}

function uniqueAddresses(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeAddress))].sort();
}
