import {
  type Address,
  type Hex,
  concat,
  decodeAbiParameters,
  getAddress,
  getContractAddress,
  keccak256,
  pad,
  parseAbiParameters,
  toFunctionSelector,
} from "viem";

export const FARM_REGISTRY = "0xF5f2718708f471e43968271956CC01aaA8c46119";
/** First block InfiniFi is indexed from (config.yaml start_block of the InfiniFi contracts). */
export const INFINIFI_START_BLOCK = 26594127;
export const MATURITY_FARM_TYPE = 2n;
export const ADD_FARMS_SELECTOR = toFunctionSelector("addFarms(uint256,address[])");
export const REMOVE_FARMS_SELECTOR = toFunctionSelector("removeFarms(uint256,address[])");
const FARM_LIST_ARGS = parseAbiParameters("uint256 farmType, address[] farms");

export function isMaturityFarmType(farmType: bigint | number): boolean {
  return BigInt(farmType) === MATURITY_FARM_TYPE;
}

/** The topic Solidity emits for an indexed `address[]`: keccak256 of the padded elements. */
export function farmListTopic(farms: readonly string[]): Hex {
  return keccak256(concat(farms.map((farm) => pad(farm.toLowerCase() as Hex, { size: 32 }))));
}

const ADDRESS_WORD = /^0{24}[0-9a-f]{40}$/;
const MAX_FARMS_PER_CALL = 64;

/**
 * FarmsAdded/FarmsRemoved index the farm list, so the log only carries its hash:
 * keccak256 of the list's 32-byte words. Any call that passes the list along
 * (addFarms/removeFarms straight from an EOA, through a timelock, a Safe or a
 * MultiSend, or a one-farm call such as MaturedFarmCleaner.removeMaturedFarm)
 * holds those same words back to back in its input. Look for a run of address
 * words, at any byte offset, whose hash is the topic.
 */
export function farmsMatchingTopic(input: string, farmsTopic: string): Address[] | undefined {
  const topic = farmsTopic.toLowerCase();
  if (keccak256("0x") === topic) return [];
  const data = input.toLowerCase().replace(/^0x/, "");
  for (let start = 0; start + 64 <= data.length; start += 2) {
    const words: string[] = [];
    for (let at = start; at + 64 <= data.length && words.length < MAX_FARMS_PER_CALL; at += 64) {
      const word = data.slice(at, at + 64);
      if (!ADDRESS_WORD.test(word) || /^0+$/.test(word)) break;
      words.push(word);
      if (keccak256(`0x${words.join("")}`) === topic) return words.map((w) => getAddress(`0x${w.slice(24)}`));
    }
  }
  return undefined;
}

/** The farm list of an `addFarms`/`removeFarms` call, or nothing for any other call. */
export function farmListCall(data: string): { selector: Hex; farmType: bigint; farms: Address[] } | undefined {
  const selector = data.slice(0, 10).toLowerCase() as Hex;
  if (selector !== ADD_FARMS_SELECTOR && selector !== REMOVE_FARMS_SELECTOR) return undefined;
  try {
    const [farmType, farms] = decodeAbiParameters(FARM_LIST_ARGS, `0x${data.slice(10)}`);
    return { selector, farmType, farms: [...farms] };
  } catch {
    return undefined;
  }
}

/**
 * RWAEscrowFarm deploys its escrow in its constructor (`escrow = new RWAEscrow(...)`),
 * its first CREATE, so the escrow sits at the farm's nonce-1 contract address.
 * Other maturity farms (Outland, FxSave, Pendle, ERC4626) create nothing, so the
 * same address stays empty forever and never emits an escrow event.
 */
export function escrowOfFarm(farm: string): Address {
  return getContractAddress({ from: farm as Address, nonce: 1n });
}

/**
 * Escrows of maturity farms that a timelock call, scheduled on Ethereum since
 * InfiniFi indexing started, will add to the registry. Registering them when the
 * call is queued covers an execution whose transaction input does not carry the
 * farm list; they stay inactive until FarmsAdded confirms them.
 */
export function scheduledMaturityEscrows(
  chainId: number,
  blockNumber: number,
  target: string,
  data: string,
): Address[] {
  if (chainId !== 1 || blockNumber < INFINIFI_START_BLOCK) return [];
  if (target.toLowerCase() !== FARM_REGISTRY.toLowerCase()) return [];
  const call = farmListCall(data);
  if (!call || call.selector !== ADD_FARMS_SELECTOR || !isMaturityFarmType(call.farmType)) return [];
  return call.farms.map(escrowOfFarm);
}
