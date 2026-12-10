import { S, createEffect } from "envio";
import {
  type PublicClient,
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  http,
  parseAbi,
  zeroAddress,
} from "viem";
import { mainnet } from "viem/chains";

export const FARM_REGISTRY = "0xF5f2718708f471e43968271956CC01aaA8c46119";
export const MATURITY_FARM_TYPE = 2n;
const registryAbi = parseAbi([
  "function getTypeFarms(uint256 farmType) view returns (address[])",
]);
const farmAbi = parseAbi(["function escrow() view returns (address)"]);
const multicallAbi = parseAbi([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
]);
const escrowCall = encodeFunctionData({ abi: farmAbi, functionName: "escrow" });

// HyperSync and HyperRPC do not serve eth_call, and Envio exposes no RPC client
// to handlers, so state reads need an archive RPC. The client is created on the
// first read, not at import: a missing URL must not stop the handler module
// (and every other contract it registers) from loading.
let client: PublicClient | undefined;
function ethereumClient(): PublicClient {
  if (client) return client;
  const rpcUrl = process.env.ENVIO_RPC_URL_ETHEREUM || process.env.ENVIO_RPC_URL;
  if (!rpcUrl) {
    throw new Error(
      "Set ENVIO_RPC_URL_ETHEREUM to an Ethereum archive RPC endpoint. InfiniFi reads FarmRegistry at the FarmsAdded block.",
    );
  }
  client = createPublicClient({ chain: mainnet, transport: http(rpcUrl) }) as PublicClient;
  return client;
}

// FarmsAdded indexes its dynamic address array as a hash. Read the actual registry at the event block.
export function isMaturityFarmType(farmType: bigint | number): boolean {
  return BigInt(farmType) === MATURITY_FARM_TYPE;
}

async function maturityEscrowsAt(blockNumber: bigint): Promise<`0x${string}`[]> {
  const rpc = ethereumClient();
  const maturity = await rpc.readContract({
    address: FARM_REGISTRY, abi: registryAbi, functionName: "getTypeFarms", args: [MATURITY_FARM_TYPE], blockNumber,
  });
  if (!maturity.length) return [];
  const results = await rpc.readContract({
    address: mainnet.contracts.multicall3.address,
    abi: multicallAbi,
    functionName: "aggregate3",
    args: [maturity.map((target) => ({ target, allowFailure: true, callData: escrowCall }))],
    blockNumber,
  });
  return results.flatMap(({ success, returnData }) => {
    if (!success || returnData.length !== 66) return [];
    const address = decodeFunctionResult({ abi: farmAbi, functionName: "escrow", data: returnData });
    return address === zeroAddress ? [] : [address];
  });
}

// contractRegister contexts have no effect caller, so registration reads directly.
export async function escrowsAt(blockNumber: bigint, farmType: bigint | number): Promise<`0x${string}`[]> {
  if (!isMaturityFarmType(farmType)) return [];
  return maturityEscrowsAt(blockNumber);
}

// Event handlers read through an Envio Effect, which dedupes the preload and
// processing passes and reports failures through Envio's effect handling.
export const maturityEscrowsEffect = createEffect(
  {
    name: "infinifiMaturityEscrows",
    input: S.bigint,
    output: S.array(S.address),
    rateLimit: false,
    cache: false,
  },
  async ({ input }) => maturityEscrowsAt(input),
);
