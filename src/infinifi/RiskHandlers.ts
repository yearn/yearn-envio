import { indexer } from "envio";
import type { InfinifiRiskEvent } from "envio";
import { keccak256, toHex, zeroAddress } from "viem";
import { eventCore } from "../eventCore.js";
import {
  ESCROW_DIRECTORY_ID,
  configuredEscrowAddresses,
  directoryValue,
  escrowIsWatched,
  escrowStatusUpdates,
  normalizeAddress,
  rememberedEscrowAddresses,
} from "./escrowSet.js";
import { FARM_REGISTRY, escrowsAt, isMaturityFarmType } from "./FarmRegistry.js";

const TIMELOCK_ROLE_SENDERS = new Set([
  "0x3d18480cc32b6ab3b833dcabd80e76cfd41c48a9", // 7-day governance timelock
  "0xee529a21cea25efdf527e85bb4c597603e14ccfc", // 90-day governance-token timelock
]);

const INFI_TOKEN_ROLES = new Set(
  ["GOVERNANCE_TOKEN_ADMIN", "GOVERNANCE_TOKEN_MINTER", "GOVERNANCE_TOKEN_BURNER"]
    .map((role) => keccak256(toHex(role)).toLowerCase()),
);
const PAR_PRICE = 10n ** 18n;
const IUSD = "0x48f9e38f3070ad8945dfeae3fa70987722e3d89c";
const ACCOUNTING = "0x7A5C5dbA4fbD0e1e1A2eCDBe752fAe55f6E842B3";
const PORTAL_HUB = "0x13025F34C1ec2A16bF68f3a3c4e986a3E85CED61";

function riskEvent(
  event: Parameters<typeof eventCore>[0],
  eventName: string,
  scopeAddress: string,
  values: Pick<Partial<InfinifiRiskEvent>, "amount" | "epoch" | "price" | "oldAssets" | "newAssets" | "account" | "positionTimestamp">,
): InfinifiRiskEvent {
  return {
    ...eventCore(event),
    eventName,
    scopeAddress,
    contractAddress: event.srcAddress,
    account: values.account,
    positionTimestamp: values.positionTimestamp,
    amount: values.amount,
    epoch: values.epoch,
    price: values.price,
    oldAssets: values.oldAssets,
    newAssets: values.newAssets,
  };
}

indexer.contractRegister({ contract: "InfinifiPortalHub", event: "VaultSet" }, async ({ event, context }) => {
  if (event.params.vault !== zeroAddress) context.chain.InfinifiOutlandVault.add(event.params.vault);
});

indexer.contractRegister({ contract: "InfinifiAccounting", event: "OracleSet" }, async ({ event, context }) => {
  if (event.params.asset.toLowerCase() === IUSD && event.params.oracle !== zeroAddress) {
    context.chain.InfinifiPriceOracle.add(event.params.oracle);
  }
});

indexer.onEvent({ contract: "InfinifiLockingController", event: "LossesApplied" }, async ({ event, context }) => {
  if (event.params.amount === 0n) return;
  context.InfinifiRiskEvent.set(riskEvent(event, "LossesApplied", event.srcAddress, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiUnwindingModule", event: "CriticalLoss" }, async ({ event, context }) => {
  if (event.params.amount === 0n) return;
  context.InfinifiRiskEvent.set(riskEvent(event, "CriticalLoss", event.srcAddress, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiUnwindingModule", event: "UnwindingStarted" }, async ({ event, context }) => {
  const { user, receiptTokens, unwindingEpochs } = event.params;
  context.InfinifiRiskEvent.set(riskEvent(event, "UnwindingStarted", event.srcAddress, {
    account: user, amount: receiptTokens, epoch: unwindingEpochs,
  }));
});

indexer.onEvent({ contract: "InfinifiUnwindingModule", event: "UnwindingCanceled" }, async ({ event, context }) => {
  const { user, startUnwindingTimestamp } = event.params;
  context.InfinifiRiskEvent.set(riskEvent(event, "UnwindingCanceled", event.srcAddress, {
    account: user, positionTimestamp: startUnwindingTimestamp,
  }));
});

indexer.onEvent({ contract: "InfinifiUnwindingModule", event: "Withdrawal" }, async ({ event, context }) => {
  const { user, startUnwindingTimestamp } = event.params;
  context.InfinifiRiskEvent.set(riskEvent(event, "Withdrawal", event.srcAddress, {
    account: user, positionTimestamp: startUnwindingTimestamp,
  }));
});

indexer.onEvent({ contract: "InfinifiStakedToken", event: "VaultLoss" }, async ({ event, context }) => {
  const { epoch, assets } = event.params;
  if (assets === 0n) return;
  context.InfinifiRiskEvent.set(riskEvent(event, "VaultLoss", event.srcAddress, { epoch, amount: assets }));
});

indexer.onEvent({ contract: "InfinifiPriceOracle", event: "PriceSet" }, async ({ event, context }) => {
  if (event.params.price >= PAR_PRICE) return;
  context.InfinifiRiskEvent.set(riskEvent(event, "PriceSet", ACCOUNTING, { price: event.params.price }));
});

indexer.onEvent({ contract: "InfinifiOutlandVault", event: "PortalUpdate" }, async ({ event, context }) => {
  const { oldAssets, newAssets } = event.params;
  context.InfinifiRiskEvent.set(riskEvent(event, "PortalUpdate", PORTAL_HUB, { oldAssets, newAssets }));
});

type EscrowSetContext = {
  InfinifiEscrowDirectory: {
    get: (id: string) => Promise<{ addresses: string } | undefined>;
    set: (row: { id: string; addresses: string }) => void;
  };
  InfinifiEscrowStatus: {
    get: (id: string) => Promise<{ active: boolean } | undefined>;
    set: (row: { id: string; active: boolean }) => void;
  };
};

async function syncEscrowSet(blockNumber: bigint, farmType: bigint | number, context: EscrowSetContext): Promise<void> {
  if (!isMaturityFarmType(farmType)) return;
  const current = await escrowsAt(blockNumber, farmType);
  const directory = await context.InfinifiEscrowDirectory.get(ESCROW_DIRECTORY_ID);
  const updates = escrowStatusUpdates(
    [...configuredEscrowAddresses(), ...rememberedEscrowAddresses(directory?.addresses)],
    current,
  );
  for (const update of updates) context.InfinifiEscrowStatus.set(update);
  context.InfinifiEscrowDirectory.set({
    id: ESCROW_DIRECTORY_ID,
    addresses: directoryValue(updates.map((update) => update.id)),
  });
}

async function recordEscrow(
  event: Parameters<typeof eventCore>[0],
  context: EscrowSetContext & { InfinifiRiskEvent: { set: (row: InfinifiRiskEvent) => void } },
  eventName: string,
  values: Pick<Partial<InfinifiRiskEvent>, "amount" | "oldAssets" | "newAssets">,
): Promise<void> {
  const status = await context.InfinifiEscrowStatus.get(normalizeAddress(event.srcAddress));
  if (!escrowIsWatched(status)) return;
  context.InfinifiRiskEvent.set(riskEvent(event, eventName, FARM_REGISTRY, values));
}

indexer.contractRegister({ contract: "InfinifiFarmRegistry", event: "FarmsAdded" }, async ({ event, context }) => {
  const escrows = await escrowsAt(BigInt(event.block.number), event.params.farmType);
  for (const escrow of escrows) context.chain.InfinifiEscrow.add(escrow);
});

indexer.onEvent({ contract: "InfinifiFarmRegistry", event: "FarmsAdded" }, async ({ event, context }) => {
  await syncEscrowSet(BigInt(event.block.number), event.params.farmType, context);
});

indexer.onEvent({ contract: "InfinifiFarmRegistry", event: "FarmsRemoved" }, async ({ event, context }) => {
  await syncEscrowSet(BigInt(event.block.number), event.params.farmType, context);
});

indexer.onEvent({ contract: "InfinifiCore", event: "RoleGranted" }, async ({ event, context }) => {
  if (
    TIMELOCK_ROLE_SENDERS.has(event.params.sender.toLowerCase()) ||
    INFI_TOKEN_ROLES.has(event.params.role.toLowerCase())
  ) return;
  context.InfinifiRiskEvent.set(riskEvent(event, "RoleGranted", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiCore", event: "RoleRevoked" }, async ({ event, context }) => {
  if (
    TIMELOCK_ROLE_SENDERS.has(event.params.sender.toLowerCase()) ||
    INFI_TOKEN_ROLES.has(event.params.role.toLowerCase())
  ) return;
  context.InfinifiRiskEvent.set(riskEvent(event, "RoleRevoked", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiEmergencyWithdrawal", event: "EmergencyWithdraw" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "EmergencyWithdraw", event.srcAddress, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiPausable", event: "Paused" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "Paused", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiPausable", event: "Unpaused" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "Unpaused", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "TokensSent" }, async ({ event, context }) => {
  await recordEscrow(event, context, "TokensSent", { amount: event.params.amount });
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "TokensWithdrawn" }, async ({ event, context }) => {
  await recordEscrow(event, context, "TokensWithdrawn", { amount: event.params.amount });
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "TotalAssetsUpdated" }, async ({ event, context }) => {
  const { oldAssets, newAssets } = event.params;
  await recordEscrow(event, context, "TotalAssetsUpdated", { oldAssets, newAssets });
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "CallSuccess" }, async ({ event, context }) => {
  await recordEscrow(event, context, "CallSuccess", {});
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "WhitelistUpdated" }, async ({ event, context }) => {
  await recordEscrow(event, context, "WhitelistUpdated", {});
});
