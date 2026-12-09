import { createPublicClient, http, parseAbi, zeroAddress } from "viem";
import { mainnet } from "viem/chains";
import { escrowsAt } from "../src/infinifi/FarmRegistry.ts";

const rpcUrl = process.env.ENVIO_RPC_URL_ETHEREUM || process.env.ENVIO_RPC_URL;
if (!rpcUrl) throw new Error("Set ENVIO_RPC_URL_ETHEREUM to an Ethereum RPC endpoint");

const client = createPublicClient({ chain: mainnet, transport: http(rpcUrl) });
const { number: blockNumber, hash } = await client.getBlock();
const accounting = "0x7A5C5dbA4fbD0e1e1A2eCDBe752fAe55f6E842B3";
const iusd = "0x48f9e38f3070ad8945dfeae3fa70987722e3d89c";
const portal = "0x13025F34C1ec2A16bF68f3a3c4e986a3E85CED61";
const accountingAbi = parseAbi(["function oracle(address) view returns (address)"]);
const portalAbi = parseAbi([
  "function getVaultChainIds() view returns (uint256[])",
  "function getVault(uint256) view returns (address)",
]);

const [escrows, oracle, chainIds] = await Promise.all([
  escrowsAt(blockNumber, 2n),
  client.readContract({
    address: accounting, abi: accountingAbi, functionName: "oracle", args: [iusd], blockNumber,
  }),
  client.readContract({ address: portal, abi: portalAbi, functionName: "getVaultChainIds", blockNumber }),
]);
const vaults = await Promise.all(chainIds.map((id) => client.readContract({
  address: portal, abi: portalAbi, functionName: "getVault", args: [id], blockNumber,
})));

if ((await client.getBlock({ blockNumber })).hash !== hash) {
  throw new Error("The snapshot block changed during discovery. Run this command again.");
}

const addresses = (values) => JSON.stringify([...new Set(values.filter((value) => value !== zeroAddress))].sort());
console.log(`INFINIFI_EVENT_START_BLOCK=${blockNumber + 1n}`);
console.log(`INFINIFI_ESCROW_ADDRESSES=${addresses(escrows)}`);
console.log(`INFINIFI_ORACLE_ADDRESSES=${addresses([oracle])}`);
console.log(`INFINIFI_OUTLAND_VAULT_ADDRESSES=${addresses(vaults)}`);
