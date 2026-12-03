/**
 * Builds an airdrop round from a CSV of `address,amount` (amount in whole $MAIN, decimals allowed).
 *
 *   npx ts-node scripts/elymain/airdrop-build.ts airdrop/round-1.csv
 *
 * Duplicate addresses are summed; rows marked ",contract" are skipped. Writes airdrop/<name>.json
 * with the Merkle root, total, and every address's amount + proof. Publish that JSON (the site
 * or IPFS) so people can claim, then call MainAirdrop.createRound(root, total, start, end, uri)
 * — or use airdrop-create-round.ts.
 */
import * as fs from "fs";
import * as path from "path";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { getAddress, parseUnits, formatUnits } from "ethers";

const file = process.argv[2];
if (!file) throw new Error("Usage: ts-node scripts/elymain/airdrop-build.ts <csv>");
const decimals = Number(process.env.MAIN_DECIMALS ?? 18);

const totals = new Map<string, bigint>();
const rows = fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
for (const line of rows) {
  const [addr, amt, flag] = line.split(",").map((s) => s.trim());
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr ?? "")) continue; // header / junk
  if (flag === "contract") continue;
  const wei = parseUnits(amt, decimals);
  if (wei === 0n) continue;
  const a = getAddress(addr);
  totals.set(a, (totals.get(a) ?? 0n) + wei);
}
if (totals.size === 0) throw new Error("No valid rows");

const values = [...totals.entries()].map(([a, v]) => [a, v.toString()] as [string, string]);
const tree = StandardMerkleTree.of(values, ["address", "uint256"]);
const total = [...totals.values()].reduce((s, v) => s + v, 0n);

const claims: Record<string, { amount: string; proof: string[] }> = {};
for (const [i, [a, v]] of tree.entries()) claims[a] = { amount: v, proof: tree.getProof(i) };

const out = path.join(path.dirname(file), path.basename(file, path.extname(file)) + ".json");
fs.writeFileSync(out, JSON.stringify({ merkleRoot: tree.root, total: total.toString(), decimals, claims }, null, 2));
console.log(`recipients : ${totals.size}`);
console.log(`total      : ${formatUnits(total, decimals)} $MAIN (${total} wei)`);
console.log(`merkleRoot : ${tree.root}`);
console.log(`written    : ${out}`);
