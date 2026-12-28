/**
 * Verifies every contract in deployments/ink-<chainId>.json on Ink's Blockscout explorer
 * (https://explorer.inkonchain.com — no API key needed).
 *
 *   npm run verify:ink
 */
import hre from "hardhat";
import { assertInk, explorerFor, loadDeployment } from "./ink";

const SOURCES: Record<string, string> = {
  StockOracle: "contracts/StockOracle.sol:StockOracle",
  StockGainsUniswapRouter: "contracts/StockGainsUniswapRouter.sol:StockGainsUniswapRouter",
  StockGainsVault: "contracts/StockGainsVault.sol:StockGainsVault",
  StonkDrawdownRetire: "contracts/StonkDrawdownRetire.sol:StonkDrawdownRetire",
  StonkFeeRouter: "contracts/StonkFeeRouter.sol:StonkFeeRouter",
  StonkWell: "contracts/StonkWell.sol:StonkWell",
  StonkPosition: "contracts/StonkPosition.sol:StonkPosition",
  MainBuybackBurn: "contracts/mainstocks/MainBuybackBurn.sol:MainBuybackBurn",
  MainAirdrop: "contracts/mainstocks/MainAirdrop.sol:MainAirdrop",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const chainId = Number((await hre.ethers.provider.getNetwork()).chainId);
  assertInk(chainId);
  const { contracts } = loadDeployment(chainId);
  const explorer = explorerFor(chainId);

  const results: [string, string, string][] = [];
  for (const [key, c] of Object.entries(contracts)) {
    console.log(`\n… ${key} ${c.address}`);
    let status = "";
    // Blockscout can take a few seconds to index a fresh contract: retry a couple of times.
    for (let attempt = 1; attempt <= 3 && !status; attempt++) {
      try {
        await hre.run("verify:verify", {
          address: c.address,
          constructorArguments: c.args,
          contract: SOURCES[c.contract],
        });
        status = "verified";
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        if (/already verified/i.test(msg)) status = "already verified";
        else if (attempt === 3) status = `FAILED: ${msg.split("\n")[0]}`;
        else await sleep(10_000);
      }
    }
    results.push([key, status, `${explorer}/address/${c.address}`]);
  }

  console.log("\n══════════════════ verification ══════════════════");
  for (const [k, r, url] of results) console.log(`${k.padEnd(18)} ${r.padEnd(18)} ${url}`);
  if (results.some(([, r]) => r.startsWith("FAILED"))) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
