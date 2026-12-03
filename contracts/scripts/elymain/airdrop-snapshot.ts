/**
 * Snapshot of $MAIN holders on Elysium, rebuilt from Transfer events.
 *
 *   MAIN_TOKEN_ADDRESS=0x… FROM_BLOCK=<launch block> [TO_BLOCK=…] [MIN_BALANCE=1]
 *   npx hardhat run scripts/elymain/airdrop-snapshot.ts --network elysium
 *
 * Writes airdrop/holders-<block>.csv (address,balance in wei). Contracts are listed too
 * (the Montra pool/hook, the airdrop and buyback contracts) — remove them before building a round.
 * Add your own "users" rows (traders, testers…) to the CSV before running airdrop-build.ts.
 */
import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";

const { ethers } = hre;
const DEAD = "0x000000000000000000000000000000000000dead";

async function main() {
  const token = (process.env.MAIN_TOKEN_ADDRESS ?? "").trim();
  if (!ethers.isAddress(token)) throw new Error("Set MAIN_TOKEN_ADDRESS");
  const from = Number(process.env.FROM_BLOCK ?? 0);
  const to = process.env.TO_BLOCK ? Number(process.env.TO_BLOCK) : await ethers.provider.getBlockNumber();
  const minBalance = ethers.parseEther(process.env.MIN_BALANCE ?? "0");
  const step = Number(process.env.LOG_STEP ?? 10_000);

  const erc20 = new ethers.Contract(token, ["event Transfer(address indexed from, address indexed to, uint256 value)"], ethers.provider);
  const balances = new Map<string, bigint>();
  const add = (a: string, v: bigint) => balances.set(a, (balances.get(a) ?? 0n) + v);

  for (let start = from; start <= to; start += step) {
    const end = Math.min(start + step - 1, to);
    const logs = await erc20.queryFilter(erc20.filters.Transfer(), start, end);
    for (const l of logs as any[]) {
      const [f, t, v] = [l.args[0].toLowerCase(), l.args[1].toLowerCase(), l.args[2] as bigint];
      if (f !== ethers.ZeroAddress) add(f, -v);
      add(t, v);
    }
    process.stdout.write(`\rblocks ${start}–${end} / ${to}`);
  }

  const rows = [...balances.entries()]
    .filter(([a, b]) => b > 0n && b >= minBalance && a !== DEAD && a !== ethers.ZeroAddress)
    .sort((x, y) => (y[1] > x[1] ? 1 : -1));

  const dir = path.join(__dirname, "../../airdrop");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `holders-${to}.csv`);
  const lines = ["address,balance"];
  for (const [a, b] of rows) {
    const isContract = (await ethers.provider.getCode(a)) !== "0x";
    lines.push(`${ethers.getAddress(a)},${b}${isContract ? ",contract" : ""}`);
  }
  fs.writeFileSync(file, lines.join("\n") + "\n");
  console.log(`\n${rows.length} holders → ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
