/**
 * Verifies every contract in deployments/ink-<chainId>.json on Ink's Blockscout explorer
 * (https://explorer.inkonchain.com — no API key needed).
 *
 *   npm run verify:ink
 *
 * Uses Blockscout's own API (POST /api/v2/smart-contracts/<address>/verification/via/standard-input)
 * with the exact compiler input Hardhat used, then checks each contract really shows as verified.
 * If that route fails, it falls back to `hardhat verify`. Any explorer error is printed in full.
 */
import hre from "hardhat";
import { INK_SEPOLIA, assertInk, explorerFor, loadDeployment } from "./ink";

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

/** Short, readable description of a non-JSON reply (e.g. an HTML error or firewall page). */
function describe(status: number, body: string): string {
  const title = body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
  if (title) return `HTTP ${status}, explorer returned a web page: "${title}"`;
  return `HTTP ${status}: ${body.replace(/\s+/g, " ").slice(0, 160)}`;
}

async function getJson(url: string, init?: RequestInit): Promise<{ status: number; json: any; text: string }> {
  const res = await fetch(url, { ...init, headers: { accept: "application/json", ...(init?.headers ?? {}) } });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}

async function isVerified(api: string, address: string): Promise<boolean> {
  try {
    const r = await getJson(`${api}/v2/smart-contracts/${address.toLowerCase()}`);
    return Boolean(r.json?.is_verified);
  } catch {
    return false;
  }
}

async function main() {
  const chainId = Number((await hre.ethers.provider.getNetwork()).chainId);
  assertInk(chainId);
  const { contracts } = loadDeployment(chainId);
  const explorer = explorerFor(chainId);
  const api =
    (process.env.INK_EXPLORER_API ?? "").trim().replace(/\/$/, "") ||
    (chainId === INK_SEPOLIA ? "https://explorer-sepolia.inkonchain.com/api" : "https://explorer.inkonchain.com/api");

  // Is the explorer API reachable at all from this computer?
  try {
    const probe = await getJson(`${api}/v2/stats`);
    if (!probe.json) {
      console.log(`⚠ The explorer API isn't answering normally from this computer (${describe(probe.status, probe.text)}).`);
      console.log("  Trying anyway. If everything fails, see the note at the end.\n");
    }
  } catch (e: any) {
    console.log(`⚠ Couldn't reach ${api} (${e?.cause?.code ?? e?.message}). Check your internet / DNS.\n`);
  }

  const results: [string, string, string][] = [];
  for (const [key, c] of Object.entries(contracts)) {
    const fqn = SOURCES[c.contract];
    process.stdout.write(`… ${key.padEnd(18)} ${c.address} `);

    if (await isVerified(api, c.address)) {
      console.log("already verified");
      results.push([key, "verified", `${explorer}/address/${c.address}#code`]);
      continue;
    }

    let status = "";
    let lastError = "";

    // 1) Blockscout standard-input API
    try {
      const build = await hre.artifacts.getBuildInfo(fqn);
      if (!build) throw new Error(`no build info for ${fqn} — run: npx hardhat compile`);
      const form = new FormData();
      form.append("compiler_version", `v${build.solcLongVersion}`);
      form.append("contract_name", fqn);
      form.append("autodetect_constructor_args", "true");
      form.append("license_type", "mit");
      form.append(
        "files[0]",
        new Blob([JSON.stringify(build.input)], { type: "application/json" }),
        "standard-input.json",
      );
      const r = await getJson(`${api}/v2/smart-contracts/${c.address.toLowerCase()}/verification/via/standard-input`, {
        method: "POST",
        body: form,
      });
      if (r.status >= 200 && r.status < 300 && r.json) {
        // Verification runs in the background: wait for it to show up.
        for (let i = 0; i < 12 && !status; i++) {
          await sleep(5_000);
          if (await isVerified(api, c.address)) status = "verified";
        }
        if (!status) lastError = `submitted (${JSON.stringify(r.json).slice(0, 120)}) but not verified after 60s`;
      } else {
        lastError = r.json ? `HTTP ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}` : describe(r.status, r.text);
      }
    } catch (e: any) {
      lastError = String(e?.cause?.code ?? e?.message ?? e);
    }

    // 2) Fallback: hardhat verify (Etherscan-compatible endpoint)
    if (!status) {
      try {
        await hre.run("verify:verify", { address: c.address, constructorArguments: c.args, contract: fqn });
        status = "verified";
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        if (/already verified/i.test(msg)) status = "verified";
        else if (await isVerified(api, c.address)) status = "verified";
        else lastError += ` | hardhat: ${msg.split("\n")[0].slice(0, 160)}`;
      }
    }

    console.log(status || "FAILED");
    results.push([key, status || `FAILED — ${lastError}`, `${explorer}/address/${c.address}#code`]);
  }

  console.log("\n══════════════════ verification ══════════════════");
  for (const [k, r, url] of results) console.log(`${k.padEnd(18)} ${r.startsWith("FAILED") ? r : "VERIFIED".padEnd(9) + url}`);

  const failed = results.filter(([, r]) => r.startsWith("FAILED"));
  if (failed.length) {
    process.exitCode = 1;
    console.log(`
${failed.length} not verified. Run "npm run verify:ink" again in a minute (already-verified ones are skipped).
If every one fails with a "web page" error, your network is blocking the explorer's API: open
${explorer} in your browser. If it shows a security check or doesn't load, switch network
(mobile data or a VPN) and run "npm run verify:ink" again.`);
  } else {
    console.log("\nAll contracts verified ✓");
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
