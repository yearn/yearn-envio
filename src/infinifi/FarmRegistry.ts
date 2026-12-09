import { createPublicClient, decodeFunctionResult, encodeFunctionData, http, parseAbi, zeroAddress } from "viem";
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
const rpcUrl = process.env.ENVIO_RPC_URL_ETHEREUM || process.env.ENVIO_RPC_URL;
if (!rpcUrl) {
  throw new Error(
    "Set ENVIO_RPC_URL_ETHEREUM to an Ethereum RPC endpoint. InfiniFi reads FarmRegistry at the event block, so the running indexer needs this URL for its whole life, not only while bin/prepare-infinifi.mjs prints the snapshot.",
  );
}
const client = createPublicClient({
  chain: mainnet,
  transport: http(rpcUrl),
});

// FarmsAdded indexes its dynamic address array as a hash. Read the actual registry at the event block.
export function isMaturityFarmType(farmType: bigint | number): boolean {
  return BigInt(farmType) === MATURITY_FARM_TYPE;
}

export async function escrowsAt(blockNumber: bigint, farmType: bigint | number) {
  if (!isMaturityFarmType(farmType)) return [];
  const maturity = await client.readContract({
    address: FARM_REGISTRY, abi: registryAbi, functionName: "getTypeFarms", args: [MATURITY_FARM_TYPE], blockNumber,
  });
  if (!maturity.length) return [];
  const results = await client.readContract({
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
