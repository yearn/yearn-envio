import { indexer } from "envio";
import type { InfinifiRiskEvent } from "envio";
import { zeroAddress } from "viem";
import { eventCore } from "../eventCore.js";

const IUSD = "0x48f9e38f3070ad8945dfeae3fa70987722e3d89c";
const ACCOUNTING = "0x7A5C5dbA4fbD0e1e1A2eCDBe752fAe55f6E842B3";
const PORTAL_HUB = "0x13025F34C1ec2A16bF68f3a3c4e986a3E85CED61";

function riskEvent(
  event: Parameters<typeof eventCore>[0],
  eventName: string,
  scopeAddress: string,
  values: Pick<Partial<InfinifiRiskEvent>, "amount" | "epoch" | "price" | "oldAssets" | "newAssets">,
): InfinifiRiskEvent {
  return {
    ...eventCore(event),
    eventName,
    scopeAddress,
    contractAddress: event.srcAddress,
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
