import { indexer } from "envio";
import type { InfinifiRiskEvent } from "envio";
import { keccak256, toHex, zeroAddress } from "viem";
import { eventCore } from "../eventCore.js";
import { FARM_REGISTRY, farmsAt } from "./FarmRegistry.js";

const LOCKING_CONTROLLER_NAME = keccak256(toHex("lockingController"));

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
  context.InfinifiRiskEvent.set(riskEvent(event, "LossesApplied", event.srcAddress, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiUnwindingModule", event: "CriticalLoss" }, async ({ event, context }) => {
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
  context.InfinifiRiskEvent.set(riskEvent(event, "VaultLoss", event.srcAddress, { epoch, amount: assets }));
});

indexer.onEvent({ contract: "InfinifiPriceOracle", event: "PriceSet" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "PriceSet", ACCOUNTING, { price: event.params.price }));
});

indexer.onEvent({ contract: "InfinifiOutlandVault", event: "PortalUpdate" }, async ({ event, context }) => {
  const { oldAssets, newAssets } = event.params;
  context.InfinifiRiskEvent.set(riskEvent(event, "PortalUpdate", PORTAL_HUB, { oldAssets, newAssets }));
});

indexer.contractRegister({ contract: "InfinifiFarmRegistry", event: "FarmsAdded" }, async ({ event, context }) => {
  const { farms, escrows } = await farmsAt(BigInt(event.block.number), event.params.farmType);
  for (const farm of farms) context.chain.InfinifiPausable.add(farm);
  for (const escrow of escrows) {
    context.chain.InfinifiEscrow.add(escrow);
    context.chain.InfinifiPausable.add(escrow);
  }
});

indexer.onEvent({ contract: "InfinifiCore", event: "RoleGranted" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "RoleGranted", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiCore", event: "RoleRevoked" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "RoleRevoked", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiCore", event: "RoleAdminChanged" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "RoleAdminChanged", event.srcAddress, {}));
});

indexer.onEvent({ contract: "InfinifiGateway", event: "AddressSet" }, async ({ event, context }) => {
  if (event.params.name.toLowerCase() === LOCKING_CONTROLLER_NAME) {
    context.InfinifiRiskEvent.set(riskEvent(event, "AddressSet", event.srcAddress, {}));
  }
});

indexer.onEvent({ contract: "InfinifiEmergencyWithdrawal", event: "EmergencyWithdraw" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "EmergencyWithdraw", event.srcAddress, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiGovernanceToken", event: "Transfer" }, async ({ event, context }) => {
  if (event.params.from === zeroAddress) {
    context.InfinifiRiskEvent.set(riskEvent(event, "Transfer", event.srcAddress, { amount: event.params.value }));
  }
});

indexer.onEvent({ contract: "InfinifiPausable", event: "Paused" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "Paused", FARM_REGISTRY, {}));
});

indexer.onEvent({ contract: "InfinifiPausable", event: "Unpaused" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "Unpaused", FARM_REGISTRY, {}));
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "TokensSent" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "TokensSent", FARM_REGISTRY, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "TokensWithdrawn" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "TokensWithdrawn", FARM_REGISTRY, { amount: event.params.amount }));
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "TotalAssetsUpdated" }, async ({ event, context }) => {
  const { oldAssets, newAssets } = event.params;
  context.InfinifiRiskEvent.set(riskEvent(event, "TotalAssetsUpdated", FARM_REGISTRY, { oldAssets, newAssets }));
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "CallSuccess" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "CallSuccess", FARM_REGISTRY, {}));
});

indexer.onEvent({ contract: "InfinifiEscrow", event: "WhitelistUpdated" }, async ({ event, context }) => {
  context.InfinifiRiskEvent.set(riskEvent(event, "WhitelistUpdated", FARM_REGISTRY, {}));
});
