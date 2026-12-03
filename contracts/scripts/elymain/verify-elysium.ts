/**
 * Verifies every contract in deployments/elysium-<chainId>.json on the Elysium Blockscout explorer
 * (https://elysium.kinetiq.xyz — no API key needed).
 *
 *   npx hardhat run scripts/elymain/verify-elysium.ts --network elysium
 */
import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";

const SOURCES: Record<string, string> = {
  StockOracle: "contracts/StockOracle.sol:StockOracle",
  StockGainsUniswapRouter: "contracts/StockGainsUniswapRouter.sol:StockGainsUniswapRouter",
  StockGainsVault: "contracts/StockGainsVault.sol:StockGainsVault",
  StonkDrawdownRetire: "contracts/StonkDrawdownRetire.sol:StonkDrawdownRetire",
  StonkFeeRouter: "contracts/StonkFeeRouter.sol:StonkFeeRouter",
  StonkWell: "contracts/StonkWell.sol:StonkWell",
  StonkPosition: "contracts/StonkPosition.sol:StonkPosition",
  MainBuybackBurn: "contracts/elymain/MainBuybackBurn.sol:MainBuybackBurn",
  MainAirdrop: "contracts/elymain/MainAirdrop.sol:MainAirdrop",
};

async function main() {
  const chainId = Number((await hre.ethers.provider.getNetwork()).chainId);
  const file = path.join(__dirname, `../../deployments/elysium-${chainId}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment file at ${file}. Deploy first.`);
  const { contracts } = JSON.parse(fs.readFileSync(file, "utf8")) as {
    contracts: Record<string, { address: string; contract: string; args: unknown[] }>;
  };
  const explorer = chainId === 99801 ? "https://testnet.elysium.kinetiq.xyz" : "https://elysium.kinetiq.xyz";

  const results: [string, string][] = [];
  for (const [key, c] of Object.entries(contracts)) {
    process.stdout.write(`… ${key.padEnd(18)} ${c.address} `);
    try {
      await hre.run("verify:verify", {
        address: c.address,
        constructorArguments: c.args,
        contract: SOURCES[c.contract],
      });
      results.push([key, "verified"]);
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      results.push([key, /already verified/i.test(msg) ? "already verified" : `FAILED: ${msg.split("\n")[0]}`]);
    }
  }
  console.log("\n══════════════ verification ══════════════");
  for (const [k, r] of results) console.log(`${k.padEnd(18)} ${r}  ${explorer}/address/${contracts[k].address}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
