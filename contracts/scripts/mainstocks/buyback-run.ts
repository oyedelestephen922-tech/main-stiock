/**
 * One buyback-and-burn pass on Ink: quote the ETH the contract holds on Uniswap, buy $MAIN, burn it.
 *
 *   npm run buyback:ink                  (SLIPPAGE_BPS=300 and MIN_SPEND=0.001 by default)
 *
 * Run it from the owner or keeper wallet (DEPLOYER_PRIVATE_KEY in .env), by hand or on a schedule.
 */
import hre from "hardhat";
import { INK, INK_SEPOLIA, assertInk, loadDeployment } from "./ink";

const { ethers } = hre;

async function main() {
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  assertInk(chainId);
  const entry = loadDeployment(chainId).contracts.MainBuybackBurn;
  if (!entry) throw new Error("MainBuybackBurn isn't deployed yet (needs MAIN_TOKEN_ADDRESS, then npm run deploy:ink).");

  const bb = await ethers.getContractAt("MainBuybackBurn", entry.address);
  const slippageBps = BigInt(process.env.SLIPPAGE_BPS ?? 300);
  if (slippageBps <= 0n || slippageBps >= 5000n) throw new Error("SLIPPAGE_BPS must be between 1 and 4999");
  const minSpend = ethers.parseEther(process.env.MIN_SPEND ?? "0.001");

  const amountIn = await ethers.provider.getBalance(entry.address);
  if (amountIn < minSpend) {
    console.log(`Buyback holds ${ethers.formatEther(amountIn)} ETH, below MIN_SPEND — nothing to do.`);
    return;
  }

  const [main, weth, route, fee] = await Promise.all([bb.main(), bb.weth(), bb.route(), bb.v3Fee()]);
  let quoted: bigint;
  if (Number(route) === 0) {
    const quoterAddr = (process.env.UNISWAP_QUOTER_V2 ?? "").trim() || (chainId === INK_SEPOLIA ? "" : INK[57073].uniswap.quoterV2);
    if (!quoterAddr) throw new Error("Set UNISWAP_QUOTER_V2 in .env for this network.");
    const quoter = new ethers.Contract(
      quoterAddr,
      [
        "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)",
      ],
      ethers.provider,
    );
    [quoted] = await quoter.quoteExactInputSingle.staticCall({
      tokenIn: weth,
      tokenOut: main,
      amountIn,
      fee,
      sqrtPriceLimitX96: 0,
    });
  } else {
    const router = new ethers.Contract(
      await bb.router(),
      ["function getAmountsOut(uint256,address[]) view returns (uint256[])"],
      ethers.provider,
    );
    const amounts: bigint[] = await router.getAmountsOut(amountIn, [weth, main]);
    quoted = amounts[1];
  }

  const minOut = (quoted * (10_000n - slippageBps)) / 10_000n;
  if (minOut === 0n) throw new Error("Quote returned 0 $MAIN — pool may be empty.");
  const deadline = Math.floor(Date.now() / 1000) + 300;

  const rc = await (await bb.buyback(amountIn, minOut, deadline)).wait();
  console.log(`Spent ${ethers.formatEther(amountIn)} ETH, burned ≥ ${ethers.formatEther(minOut)} $MAIN — tx ${rc?.hash}`);
  console.log("Total burned so far:", ethers.formatEther(await bb.totalBurned()), "$MAIN");
}

main().catch((e) => {
  console.error("✗", e?.shortMessage ?? e?.message ?? e);
  process.exitCode = 1;
});
