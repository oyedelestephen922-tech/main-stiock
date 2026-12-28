/**
 * Shows the ETH balance of the deployer and keeper wallets on Ink.
 *
 *   npm run balance:ink
 */
import hre from "hardhat";
import { assertInk } from "./ink";

const { ethers } = hre;

async function main() {
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  assertInk(chainId);
  const rows: [string, string][] = [];
  const signers = await ethers.getSigners();
  if (signers[0]) rows.push(["Deployer", signers[0].address]);
  const keeper = (process.env.KEEPER_ADDRESS ?? "").trim();
  if (ethers.isAddress(keeper)) rows.push(["Keeper", keeper]);
  if (rows.length === 0) throw new Error("No wallets in .env. Run `npm run new wallet` first.");

  console.log(`Ink chain ${chainId}`);
  for (const [label, addr] of rows) {
    const bal = await ethers.provider.getBalance(addr);
    console.log(`${label.padEnd(9)} ${addr}  ${ethers.formatEther(bal)} ETH${bal === 0n ? "  ← needs ETH" : ""}`);
  }
}

main().catch((e) => {
  console.error("✗", e?.shortMessage ?? e?.message ?? e);
  process.exitCode = 1;
});
