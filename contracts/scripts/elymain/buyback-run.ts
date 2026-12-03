/**
 * One buyback-and-burn pass: claim $MAIN creator fees from Montra, quote the swap, buy, burn.
 *
 *   SLIPPAGE_BPS=300 npx hardhat run scripts/elymain/buyback-run.ts --network elysium
 *
 * Run it by hand or on a schedule (cron) from the owner or a keeper wallet.
 */
import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";

const { ethers } = hre;

async function main() {
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, `../../deployments/elysium-${chainId}.json`), "utf8"));
  const entry = dep.contracts.MainBuybackBurn;
  if (!entry) throw new Error("MainBuybackBurn isn't deployed yet");
  const bb = await ethers.getContractAt("MainBuybackBurn", entry.address);
  const slippageBps = BigInt(process.env.SLIPPAGE_BPS ?? 300);
  const minSpend = ethers.parseEther(process.env.MIN_SPEND ?? "0.01");

  const pending: bigint = await bb.pendingFees();
  if (pending > 0n) {
    await (await bb.claimFees()).wait();
    console.log("claimed", ethers.formatEther(pending), "in creator fees");
  }
  const amountIn: bigint = await bb.quoteBalance();
  if (amountIn < minSpend) return console.log("balance", ethers.formatEther(amountIn), "below MIN_SPEND; nothing to do");

  const router = new ethers.Contract(
    entry.args[2],
    ["function quoteExactIn((address,address,uint24,int24,address),bool,uint128) returns (uint256)"],
    ethers.provider,
  );
  const key = await bb.poolKey();
  const quoted: bigint = await router.quoteExactIn.staticCall(
    [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    await bb.buyZeroForOne(),
    amountIn,
  );
  const minOut = (quoted * (10_000n - slippageBps)) / 10_000n;
  const deadline = Math.floor(Date.now() / 1000) + 300;
  const rc = await (await bb.buyback(amountIn, minOut, deadline)).wait();
  console.log(`spent ${ethers.formatEther(amountIn)} HYPE, burned ≥ ${ethers.formatEther(minOut)} $MAIN — tx ${rc?.hash}`);
  console.log("total burned so far:", ethers.formatEther(await bb.totalBurned()), "$MAIN");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
