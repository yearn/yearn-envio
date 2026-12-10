import { getAddress } from "viem";

export const ESCROW_DIRECTORY_ID = "known";

// Maturity escrows at block 26594126, the block before InfiniFi indexing starts.
const INITIAL_ESCROW_ADDRESSES = [
  "0x1532f095F8daa79d22a2475FD50c7109add394bB",
  "0x1B3A2680713Aa1CdAE1403F7D2B1D5E936d9927C",
  "0x238C9C4A76F360F65e9A0Db95CC3B1C87b192779",
  "0x36Af17FB7818C1c611340cAAAe6adbB7B72a8452",
  "0x4a17ed3Fb3D8768B2A05Db6F1d1CFAE108c6Be44",
  "0x6439eb9DADC7977BC1ADC027B10Fb1749AF869A5",
  "0x7912Eaff92B2f5Bc64Cdd21C76d79FFC12eA855E",
  "0x868C82b7BAa3675F9Da1404510DB60c1f6A7741A",
  "0x88026cd3A7f9Ea4232db0Bc77dAEeeDe3e79C927",
] as const;

export function normalizeAddress(value: string): string {
  return getAddress(value).toLowerCase();
}

export function configuredEscrowAddresses(): string[] {
  return uniqueAddresses(INITIAL_ESCROW_ADDRESSES);
}

export function rememberedEscrowAddresses(raw: string | undefined): string[] {
  if (raw === undefined || raw === "") return [];
  return uniqueAddresses(parseAddressJson(raw, "InfiniFi escrow directory is corrupt"));
}

/** Status rows for escrows whose farms were just added (active) or removed (inactive). */
export function escrowChangeUpdates(escrows: readonly string[], active: boolean): { id: string; active: boolean }[] {
  return uniqueAddresses(escrows).map((id) => ({ id, active }));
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

type EscrowStatusStore = {
  InfinifiEscrowStatus: {
    get: (id: string) => Promise<{ active: boolean } | undefined>;
    set: (row: { id: string; active: boolean }) => void;
  };
};

/**
 * Escrows registered ahead of their FarmsAdded start inactive, so their events are
 * not recorded before the farm is in the registry. Snapshot escrows and escrows
 * that already have a status keep it.
 */
export async function markEscrowsPending(escrows: readonly string[], context: EscrowStatusStore): Promise<void> {
  const configured = new Set(configuredEscrowAddresses());
  for (const id of uniqueAddresses(escrows)) {
    if (configured.has(id) || (await context.InfinifiEscrowStatus.get(id))) continue;
    context.InfinifiEscrowStatus.set({ id, active: false });
  }
}
