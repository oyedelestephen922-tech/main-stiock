/**
 * ElyMain — deploy every contract to Elysium (chain 99901).
 *
 *   npx hardhat run scripts/elymain/deploy-elysium.ts --network elysium
 *
 * Resumable: each address is saved to deployments/elysium-<chainId>.json as soon as it is mined,
 * so re-running skips what already exists. Run it once now for the core contracts, and again
 * after $MAIN launches on Montra (with MAIN_TOKEN_ADDRESS set) to add buyback-and-burn + airdrop.
 *
 * Env (contracts/.env):
 *   DEPLOYER_PRIVATE_KEY   wallet with HYPE on Elysium for gas (never commit it)
 *   ELYSIUM_RPC            optional, default https://rpc.montramarkets.xyz
 *   KEEPER_ADDRESS         optional keeper for oracle / wells / buyback
 *   OWNER_ADDRESS          optional final owner for buyback + airdrop (e.g. a multisig); default deployer
 *   MAIN_TOKEN_ADDRESS     $MAIN on Elysium — only known after the Montra launch
 *   MAIN_QUOTE_ADDRESS     pool quote asset; empty = native HYPE
 *   MONTRA_ROUTER, MONTRA_HOOK  optional overrides; otherwise read from the Montra registry
 *   HANDOFF_FEES=true      if the deployer is the pool's current fee recipient, point the
 *                          $MAIN creator fees at the buyback contract
 *   ELYSIUM_USD_TOKEN, ELYSIUM_EQUITY_TOKENS  optional, see deployWells() below
 */
import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";

const { ethers } = hre;

const MONTRA_REGISTRY = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
const MONTRA_FEE = 0x800000; // dynamic-fee flag used by every Montra pool
const MONTRA_TICK_SPACING = 200;

type Entry = { address: string; contract: string; args: unknown[] };
type Cache = { chainId: number; contracts: Record<string, Entry>; notes?: string[] };

const env = (k: string) => (process.env[k] ?? "").trim();
const envAddr = (k: string) => {
  const v = env(k);
  if (!v) return "";
  if (!ethers.isAddress(v)) throw new Error(`${k} is not a valid address: ${v}`);
  return ethers.getAddress(v);
};

async function main() {
  const [deployer] = await ethers.getSigners();
  const { chainId: cid } = await ethers.provider.getNetwork();
  const chainId = Number(cid);
  if (chainId !== 99901 && chainId !== 99801 && chainId !== 31337) {
    throw new Error(`Refusing to deploy: connected to chain ${chainId}, expected Elysium (99901) or its testnet (99801).`);
  }

  const cacheFile = path.join(__dirname, `../../deployments/elysium-${chainId}.json`);
  const cache: Cache = fs.existsSync(cacheFile)
    ? JSON.parse(fs.readFileSync(cacheFile, "utf8"))
    : { chainId, contracts: {} };
  const save = () => {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 2));
  };

  const keeper = envAddr("KEEPER_ADDRESS") || deployer.address;
  const finalOwner = envAddr("OWNER_ADDRESS") || deployer.address;
  const bal = await ethers.provider.getBalance(deployer.address);

  console.log("══════════════════════════════════════════════");
  console.log(" ElyMain → Elysium deployment");
  console.log(" Chain ID:", chainId, " Deployer:", deployer.address);
  console.log(" Balance :", ethers.formatEther(bal), "HYPE");
  console.log(" Keeper  :", keeper, " Owner:", finalOwner);
  console.log("══════════════════════════════════════════════");
  if (bal === 0n && chainId !== 31337) throw new Error("Deployer has no HYPE on Elysium for gas. Bridge some first.");

  async function deploy(key: string, contract: string, args: unknown[]): Promise<string> {
    const existing = cache.contracts[key];
    if (existing) {
      const code = await ethers.provider.getCode(existing.address);
      if (code !== "0x") {
        console.log(`✓ ${key.padEnd(18)} ${existing.address} (already deployed)`);
        return existing.address;
      }
    }
    process.stdout.write(`… ${key.padEnd(18)} deploying ${contract} `);
    const c = await ethers.deployContract(contract, args);
    await c.waitForDeployment();
    const address = await c.getAddress();
    cache.contracts[key] = { address, contract, args };
    save();
    console.log(`→ ${address}`);
    return address;
  }

  // ── 1. Core MainStocks / StonkWell contracts ─────────────────────────
  const oracle = await deploy("StockOracle", "StockOracle", []);
  const router = await deploy("TradeRouter", "StockGainsUniswapRouter", [ethers.ZeroAddress, ethers.ZeroAddress, oracle]);
  await deploy("Vault", "StockGainsVault", [oracle, router]);

  const mainToken = envAddr("MAIN_TOKEN_ADDRESS");
  const retire = await deploy("DrawdownRetire", "StonkDrawdownRetire", [mainToken || ethers.ZeroAddress]);
  const feeRouter = await deploy("FeeRouter", "StonkFeeRouter", [retire]);

  if (keeper !== deployer.address) {
    const o = await ethers.getContractAt("StockOracle", oracle);
    try {
      await (await o.setKeeper(keeper, true)).wait();
      console.log("  oracle keeper set:", keeper);
    } catch {
      /* already set or not owner */
    }
  }

  await deployWells(deploy, oracle, feeRouter, keeper);

  // ── 2. $MAIN buyback-and-burn + airdrop (need the Montra token) ─────
  if (!mainToken) {
    console.log("\n⏸  MAIN_TOKEN_ADDRESS not set — skipping MainBuybackBurn and MainAirdrop.");
    console.log("   Launch $MAIN on montramarkets.xyz, put its address in .env and run this again.");
  } else {
    const quote = envAddr("MAIN_QUOTE_ADDRESS") || ethers.ZeroAddress;
    const { montraRouter, montraHook } = await resolveMontra();

    // Check the pool exists before deploying anything that depends on it.
    const [c0, c1] = BigInt(quote) < BigInt(mainToken) ? [quote, mainToken] : [mainToken, quote];
    const poolId = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "address", "uint24", "int24", "address"],
        [c0, c1, MONTRA_FEE, MONTRA_TICK_SPACING, montraHook],
      ),
    );
    const hook = new ethers.Contract(
      montraHook,
      [
        "function recipientOf(bytes32) view returns (address)",
        "function updateRecipient(bytes32,address)",
      ],
      deployer,
    );
    const currentRecipient: string = await hook.recipientOf(poolId);
    if (currentRecipient === ethers.ZeroAddress) {
      throw new Error(
        `No Montra pool found for $MAIN ${mainToken} (poolId ${poolId}). Check MAIN_TOKEN_ADDRESS / MAIN_QUOTE_ADDRESS.`,
      );
    }
    console.log(`\n  $MAIN pool ${poolId}\n  current fee recipient ${currentRecipient}`);

    const buyback = await deploy("MainBuybackBurn", "MainBuybackBurn", [
      mainToken,
      quote,
      montraRouter,
      montraHook,
      MONTRA_FEE,
      MONTRA_TICK_SPACING,
      deployer.address,
    ]);
    const airdrop = await deploy("MainAirdrop", "MainAirdrop", [mainToken, deployer.address]);

    const bb = await ethers.getContractAt("MainBuybackBurn", buyback);
    if (keeper !== deployer.address && !(await bb.isKeeper(keeper))) {
      await (await bb.setKeeper(keeper, true)).wait();
      console.log("  buyback keeper set:", keeper);
    }

    if (env("HANDOFF_FEES") === "true") {
      if (currentRecipient.toLowerCase() === buyback.toLowerCase()) {
        console.log("  creator fees already flow to MainBuybackBurn ✓");
      } else if (currentRecipient.toLowerCase() === deployer.address.toLowerCase()) {
        await (await hook.updateRecipient(poolId, buyback)).wait();
        console.log("  creator fees now flow to MainBuybackBurn ✓");
      } else {
        console.log(`  ⚠ fee recipient is ${currentRecipient}, not the deployer — hand off from that wallet.`);
      }
    } else {
      console.log("  (set HANDOFF_FEES=true to route $MAIN creator fees into the buyback)");
    }

    if (finalOwner !== deployer.address) {
      for (const [name, addr] of [["MainBuybackBurn", buyback], ["MainAirdrop", airdrop]] as const) {
        const c = await ethers.getContractAt(name, addr);
        if ((await c.owner()).toLowerCase() === deployer.address.toLowerCase()) {
          await (await c.transferOwnership(finalOwner)).wait();
          console.log(`  ${name}: ownership offered to ${finalOwner} (it must call acceptOwnership)`);
        }
      }
    }
  }

  // ── 3. Export for the website ───────────────────────────────────────
  const out = path.resolve(__dirname, "../../../src/lib/contracts/deployed-elysium.json");
  const manifest = {
    network: chainId === 99901 ? "Elysium" : chainId === 99801 ? "Elysium Testnet" : "local",
    chainId,
    explorer: chainId === 99801 ? "https://testnet.elysium.kinetiq.xyz" : "https://elysium.kinetiq.xyz",
    contracts: Object.fromEntries(Object.entries(cache.contracts).map(([k, v]) => [k, v.address])),
    updatedAt: new Date().toISOString(),
  };
  if (chainId !== 31337) fs.writeFileSync(out, JSON.stringify(manifest, null, 2));

  console.log("\nDone. Addresses:", cacheFile);
  console.log("Next: npx hardhat run scripts/elymain/verify-elysium.ts --network elysium");
}

async function resolveMontra() {
  let montraRouter = envAddr("MONTRA_ROUTER");
  let montraHook = envAddr("MONTRA_HOOK");
  const registry = new ethers.Contract(MONTRA_REGISTRY, ["function get(bytes32) view returns (address)"], ethers.provider);
  const lookup = async (names: string[]) => {
    for (const n of names) {
      try {
        const a: string = await registry.get(ethers.encodeBytes32String(n));
        if (a && a !== ethers.ZeroAddress) return ethers.getAddress(a);
      } catch {
        /* try next */
      }
    }
    return "";
  };
  if (!montraRouter) montraRouter = await lookup(["router", "Router", "launchRouter", "LaunchRouter"]);
  if (!montraHook) montraHook = await lookup(["hook", "Hook", "launchHook", "LaunchHook"]);
  if (!montraRouter || !montraHook) {
    throw new Error(
      "Couldn't read Montra's router/hook from the registry. Copy them from montramarkets.xyz/docs/contracts into MONTRA_ROUTER and MONTRA_HOOK.",
    );
  }
  for (const [k, a] of [["router", montraRouter], ["hook", montraHook]]) {
    if ((await ethers.provider.getCode(a)) === "0x") throw new Error(`Montra ${k} ${a} has no code on this chain.`);
  }
  console.log("  Montra router:", montraRouter, " hook:", montraHook);
  return { montraRouter, montraHook };
}

/**
 * StonkWell markets wrap a tokenized stock against a USD token. Robinhood's stock tokens and USDG
 * don't exist on Elysium, so these are skipped unless you name Elysium equivalents:
 *   ELYSIUM_USD_TOKEN=0x…
 *   ELYSIUM_EQUITY_TOKENS=[{"ticker":"TSLA","name":"Tesla Well","symbol":"wTSLA","address":"0x…"}]
 */
async function deployWells(
  deploy: (k: string, c: string, a: unknown[]) => Promise<string>,
  oracle: string,
  feeRouter: string,
  keeper: string,
) {
  const usd = envAddr("ELYSIUM_USD_TOKEN");
  const raw = env("ELYSIUM_EQUITY_TOKENS");
  if (!usd || !raw) {
    console.log("\n⏸  No Elysium stock/USD tokens configured — skipping StonkWell markets (see deployWells()).");
    return;
  }
  const list: { ticker: string; name: string; symbol: string; address: string }[] = JSON.parse(raw);
  for (const t of list) {
    const well = await deploy(`Well_${t.ticker}`, "StonkWell", [t.name, t.symbol, t.address, usd, oracle, feeRouter, keeper]);
    const pos = await deploy(`Position_${t.ticker}`, "StonkPosition", [well, keeper]);
    const w = await ethers.getContractAt("StonkWell", well);
    if ((await w.position()).toLowerCase() !== pos.toLowerCase()) await (await w.setPosition(pos)).wait();
  }
}

main().catch((e) => {
  console.error("\n✗", e.message ?? e);
  process.exitCode = 1;
});
