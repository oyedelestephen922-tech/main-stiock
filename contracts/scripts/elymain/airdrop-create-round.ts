/**
 * Funds MainAirdrop (if needed) and publishes a round built by airdrop-build.ts.
 *
 *   ROUND_FILE=airdrop/round-1.json ROUND_DAYS=30 ROUND_URI=https://elymain.fun/airdrop/round-1.json
 *   npx hardhat run scripts/elymain/airdrop-create-round.ts --network elysium
 *
 * Transfers any shortfall of $MAIN from the deployer wallet to the airdrop contract first.
 */
import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";

const { ethers } = hre;

async function main() {
  const [signer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, `../../deployments/elysium-${chainId}.json`), "utf8"));
  const airdropAddr = dep.contracts.MainAirdrop?.address;
  if (!airdropAddr) throw new Error("MainAirdrop isn't deployed yet");

  const round = JSON.parse(fs.readFileSync(process.env.ROUND_FILE ?? "", "utf8"));
  const total = BigInt(round.total);
  const days = Number(process.env.ROUND_DAYS ?? 30);
  const end = Math.floor(Date.now() / 1000) + days * 86400;

  const drop = await ethers.getContractAt("MainAirdrop", airdropAddr);
  const token = await ethers.getContractAt("MockERC20", await drop.token()); // any ERC-20 ABI
  const free: bigint = await drop.unreserved();
  if (free < total) {
    const need = total - free;
    console.log(`Funding airdrop with ${ethers.formatEther(need)} $MAIN…`);
    await (await token.connect(signer).transfer(airdropAddr, need)).wait();
  }
  const tx = await drop.createRound(round.merkleRoot, total, 0, end, process.env.ROUND_URI ?? "");
  const rc = await tx.wait();
  console.log(`Round created (tx ${rc?.hash}), claims open until ${new Date(end * 1000).toISOString()}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
