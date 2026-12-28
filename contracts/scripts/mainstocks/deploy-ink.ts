/**
 * MainStocks — deploy every contract to Ink (chain 57073).
 *
 *   npm run new wallet      (once: creates the deployer + keeper wallets in .env)
 *   npm run deploy:ink
 *
 * Resumable: each address is saved to deployments/ink-<chainId>.json the moment it is mined,
 * so running it again skips what already exists. Run it once now for the core contracts, then
 * again once $MAIN exists on Ink (MAIN_TOKEN_ADDRESS in .env) to add buyback-and-burn + airdrop.
 *
 * Env (contracts/.env): see .env.example.
 */
import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { INK, INK_MAINNET, INK_SEPOLIA, LOCAL, assertInk, deploymentFile, explorerFor, type Deployment } from "./ink";

const { ethers } = hre;

const env = (k: string) => (process.env[k] ?? "").trim();
const envAddr = (k: string) => {
  const v = env(k);
  if (!v) return "";
  if (!ethers.isAddress(v)) throw new Error(`${k} in .env is not a valid address: ${v}`);
  return ethers.getAddress(v);
};

async function main() {
  const signers = await ethers.getSigners();
  if (signers.length === 0) {
    throw new Error("No deployer key found. Run `npm run new wallet` first (it writes contracts/.env).");
  }
  const [deployer] = signers;
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  assertInk(chainId);

  const net = chainId === INK_SEPOLIA ? INK[INK_SEPOLIA] : INK[INK_MAINNET];
  const uni = {
    v2Factory: envAddr("UNISWAP_V2_FACTORY") || net.uniswap.v2Factory,
    v2Router02: envAddr("UNISWAP_V2_ROUTER") || net.uniswap.v2Router02,
    v3Factory: envAddr("UNISWAP_V3_FACTORY") || net.uniswap.v3Factory,
    swapRouter02: envAddr("UNISWAP_SWAP_ROUTER02") || net.uniswap.swapRouter02,
  };
  const weth = envAddr("WETH_ADDRESS") || net.weth;

  const file = deploymentFile(chainId);
  const dep: Deployment = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : { chainId, network: chainId === LOCAL ? "local" : net.name, contracts: {} };
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(dep, null, 2) + "\n");
  };

  const keeper = envAddr("KEEPER_ADDRESS") || deployer.address;
  const finalOwner = envAddr("OWNER_ADDRESS") || deployer.address;
  const expected = envAddr("DEPLOYER_ADDRESS");
  if (expected && expected !== deployer.address) {
    throw new Error(`DEPLOYER_ADDRESS (${expected}) doesn't match DEPLOYER_PRIVATE_KEY (${deployer.address}). Fix .env.`);
  }
  const bal = await ethers.provider.getBalance(deployer.address);

  console.log("══════════════════════════════════════════════════");
  console.log(` MainStocks → ${dep.network} (chain ${chainId})`);
  console.log(" Deployer:", deployer.address);
  console.log(" Balance :", ethers.formatEther(bal), "ETH");
  console.log(" Keeper  :", keeper);
  console.log(" Owner   :", finalOwner);
  console.log("══════════════════════════════════════════════════");
  if (bal === 0n) {
    throw new Error(`The deployer has no ETH on ${dep.network}. Send ETH on Ink to ${deployer.address} and run again.`);
  }

  async function deploy(key: string, contract: string, args: unknown[]): Promise<string> {
    const existing = dep.contracts[key];
    if (existing && (await ethers.provider.getCode(existing.address)) !== "0x") {
      console.log(`✓ ${key.padEnd(18)} ${existing.address} (already deployed)`);
      return existing.address;
    }
    process.stdout.write(`… ${key.padEnd(18)} deploying ${contract} `);
    const c = await ethers.deployContract(contract, args);
    await c.waitForDeployment();
    const address = await c.getAddress();
    dep.contracts[key] = { address, contract, args };
    save();
    console.log(`→ ${address}`);
    return address;
  }

  // ── 1. Core MainStocks contracts ────────────────────────────────────
  const oracle = await deploy("StockOracle", "StockOracle", []);
  const tradeRouter = await deploy("TradeRouter", "StockGainsUniswapRouter", [
    uni.v3Factory || ethers.ZeroAddress,
    uni.swapRouter02 || ethers.ZeroAddress,
    oracle,
  ]);
  await deploy("Vault", "StockGainsVault", [oracle, tradeRouter]);

  const mainToken = envAddr("MAIN_TOKEN_ADDRESS");
  const retire = await deploy("DrawdownRetire", "StonkDrawdownRetire", [mainToken || ethers.ZeroAddress]);
  const feeRouter = await deploy("FeeRouter", "StonkFeeRouter", [retire]);

  if (keeper !== deployer.address) {
    const o = await ethers.getContractAt("StockOracle", oracle);
    if (!(await o.isKeeper(keeper).catch(() => false))) {
      await (await o.setKeeper(keeper, true)).wait();
      console.log("  oracle keeper set:", keeper);
    }
  }

  await deployWells(deploy, oracle, feeRouter, keeper);

  // ── 2. $MAIN buyback-and-burn + airdrop ─────────────────────────────
  if (!mainToken) {
    console.log("\n⏸  MAIN_TOKEN_ADDRESS is empty — skipping MainBuybackBurn and MainAirdrop.");
    console.log("   Once $MAIN exists on Ink, put its address in .env and run `npm run deploy:ink` again.");
  } else {
    if ((await ethers.provider.getCode(mainToken)) === "0x") {
      throw new Error(`MAIN_TOKEN_ADDRESS ${mainToken} has no contract on ${dep.network}.`);
    }
    const dex = (env("MAIN_DEX") || "v3").toLowerCase();
    if (dex !== "v3" && dex !== "v2") throw new Error(`MAIN_DEX must be v3 or v2 (got "${dex}")`);
    const fee = dex === "v3" ? Number(env("MAIN_V3_FEE") || 10000) : 0;

    // Refuse to deploy a buyback whose pool doesn't exist (ETH sent to it could never be used).
    if (dex === "v3") {
      if (!uni.v3Factory || !uni.swapRouter02) throw new Error("No Uniswap V3 addresses for this network.");
      const f = new ethers.Contract(uni.v3Factory, ["function getPool(address,address,uint24) view returns (address)"], ethers.provider);
      const pool: string = await f.getPool(weth, mainToken, fee);
      if (pool === ethers.ZeroAddress) {
        throw new Error(`No Uniswap V3 MAIN/WETH pool with fee ${fee} on Ink. Check MAIN_V3_FEE (100/500/3000/10000) or set MAIN_DEX=v2.`);
      }
      console.log(`\n  Uniswap V3 MAIN/WETH pool (fee ${fee}): ${pool}`);
    } else {
      if (!uni.v2Factory || !uni.v2Router02) throw new Error("No Uniswap V2 addresses for this network.");
      const f = new ethers.Contract(uni.v2Factory, ["function getPair(address,address) view returns (address)"], ethers.provider);
      const pair: string = await f.getPair(weth, mainToken);
      if (pair === ethers.ZeroAddress) throw new Error("No Uniswap V2 MAIN/WETH pair on Ink. Set MAIN_DEX=v3 if $MAIN trades on V3.");
      console.log(`\n  Uniswap V2 MAIN/WETH pair: ${pair}`);
    }

    const buyback = await deploy("MainBuybackBurn", "MainBuybackBurn", [
      mainToken,
      weth,
      dex === "v3" ? 0 : 1,
      dex === "v3" ? uni.swapRouter02 : uni.v2Router02,
      fee,
      deployer.address,
    ]);
    const airdrop = await deploy("MainAirdrop", "MainAirdrop", [mainToken, deployer.address]);

    const bb = await ethers.getContractAt("MainBuybackBurn", buyback);
    if (keeper !== deployer.address && !(await bb.isKeeper(keeper))) {
      await (await bb.setKeeper(keeper, true)).wait();
      console.log("  buyback keeper set:", keeper);
    }

    if (finalOwner !== deployer.address) {
      for (const [name, addr] of [["MainBuybackBurn", buyback], ["MainAirdrop", airdrop]] as const) {
        const c = await ethers.getContractAt(name, addr);
        if ((await c.owner()).toLowerCase() === deployer.address.toLowerCase()) {
          await (await c.transferOwnership(finalOwner)).wait();
          console.log(`  ${name}: ownership offered to ${finalOwner} — it must call acceptOwnership()`);
        }
      }
    }
  }

  // ── 3. Export addresses for the website ────────────────────────────
  if (chainId !== LOCAL) {
    const out = path.resolve(__dirname, "../../../src/lib/contracts/deployed-ink.json");
    const manifest = {
      network: dep.network,
      chainId,
      explorer: explorerFor(chainId),
      contracts: Object.fromEntries(Object.entries(dep.contracts).map(([k, v]) => [k, v.address])),
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
    console.log("\nWebsite addresses written to src/lib/contracts/deployed-ink.json");
  }

  console.log(`Deployment record: ${file}`);
  console.log("Next: npm run verify:ink");
}

/**
 * StonkWell markets wrap a tokenized stock against a USD token. They're deployed only when you
 * name the Ink token addresses in .env:
 *   INK_USD_TOKEN=0x…
 *   INK_EQUITY_TOKENS=[{"ticker":"TSLA","name":"Tesla Well","symbol":"wTSLA","address":"0x…"}]
 */
async function deployWells(
  deploy: (k: string, c: string, a: unknown[]) => Promise<string>,
  oracle: string,
  feeRouter: string,
  keeper: string,
) {
  const usd = envAddr("INK_USD_TOKEN");
  const raw = env("INK_EQUITY_TOKENS");
  if (!usd || !raw) {
    console.log("\n⏸  No Ink stock/USD tokens in .env — skipping StonkWell markets (see deployWells()).");
    return;
  }
  const list: { ticker: string; name: string; symbol: string; address: string }[] = JSON.parse(raw);
  for (const t of list) {
    if (!ethers.isAddress(t.address)) throw new Error(`Bad address for ${t.ticker} in INK_EQUITY_TOKENS`);
    const well = await deploy(`Well_${t.ticker}`, "StonkWell", [t.name, t.symbol, t.address, usd, oracle, feeRouter, keeper]);
    const pos = await deploy(`Position_${t.ticker}`, "StonkPosition", [well, keeper]);
    const w = await ethers.getContractAt("StonkWell", well);
    if ((await w.position()).toLowerCase() !== pos.toLowerCase()) await (await w.setPosition(pos)).wait();
  }
}

main().catch((e) => {
  console.error("\n✗", e?.shortMessage ?? e?.message ?? e);
  process.exitCode = 1;
});
