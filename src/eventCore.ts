import type { WatchedContract } from "envio";
import { getAddress } from "viem";
import { isAllocationChain } from "./allocation/chains.js";

export const addr = (a: string | undefined): string | undefined =>
  a ? getAddress(a) : undefined;

export const eventId = (event: {
  chainId: number;
  block: { number: number };
  logIndex: number;
}): string => `${event.chainId}_${event.block.number}_${event.logIndex}`;

export const eventCore = (event: any) => ({
  id: eventId(event),
  chainId: event.chainId,
  blockNumber: event.block.number,
  blockTimestamp: event.block.timestamp,
  blockHash: event.block.hash,
  transactionHash: event.transaction.hash,
  transactionIndex: event.transaction.transactionIndex,
  transactionFrom: addr(event.transaction.from),
  logIndex: event.logIndex,
});

export const allocatorContract = (chainId: number): string =>
  isAllocationChain(chainId) ? "AssignedDebtAllocator" : "DebtAllocator";

// Call beside every `context.chain.<contractName>.add(address)`: the first
// registration fixes the block this indexer watches the address from.
export const watch = (
  context: { WatchedContract: { getOrCreate: (entity: WatchedContract) => Promise<WatchedContract> } },
  event: { chainId: number; block: { number: number } },
  contractName: string,
  address: string,
) =>
  context.WatchedContract.getOrCreate({
    id: `${event.chainId}_${contractName}_${getAddress(address)}`,
    chainId: event.chainId,
    address: getAddress(address),
    contractName,
    registrationBlock: event.block.number,
  });
