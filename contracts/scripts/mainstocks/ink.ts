/**
 * Shared Ink settings for every MainStocks script.
 *
 * Uniswap addresses: developers.uniswap.org/deployments (Ink, chain 57073).
 * WETH is the OP Stack predeploy, the same on every OP Stack chain.
 */
import * as fs from "fs";
import * as path from "path";

export const INK_MAINNET = 57073;
export const INK_SEPOLIA = 763373;
export const LOCAL = 31337;

export const INK = {
  [INK_MAINNET]: {
    name: "Ink",
    explorer: "https://explorer.inkonchain.com",
    weth: "0x4200000000000000000000000000000000000006",
    uniswap: {
      v2Factory: "0xfe57A6BA1951F69aE2Ed4abe23e0f095DF500C04",
      v2Router02: "0xB3FB126ACDd5AdCA2f50Ac644a7a2303745f18b4",
      v3Factory: "0x640887A9ba3A9C53Ed27D0F7e8246A4F933f3424",
      quoterV2: "0x96b572D2d880cf2Fa2563651BD23ADE6f5516652",
      swapRouter02: "0x177778F19E89dD1012BdBe603F144088A95C4B53",
    },
  },
  [INK_SEPOLIA]: {
    name: "Ink Sepolia",
    explorer: "https://explorer-sepolia.inkonchain.com",
    weth: "0x4200000000000000000000000000000000000006",
    // Uniswap isn't officially deployed on Ink Sepolia: set UNISWAP_* in .env to test there.
    uniswap: {
      v2Factory: "",
      v2Router02: "",
      v3Factory: "",
      quoterV2: "",
      swapRouter02: "",
    },
  },
} as const;

export type InkChainId = typeof INK_MAINNET | typeof INK_SEPOLIA;

export type Entry = { address: string; contract: string; args: unknown[] };
export type Deployment = { chainId: number; network: string; contracts: Record<string, Entry> };

export function assertInk(chainId: number): void {
  if (chainId !== INK_MAINNET && chainId !== INK_SEPOLIA && chainId !== LOCAL) {
    throw new Error(
      `Connected to chain ${chainId}. MainStocks deploys only to Ink (57073) or Ink Sepolia (763373). Use --network ink`,
    );
  }
}

export function deploymentFile(chainId: number): string {
  return path.join(__dirname, `../../deployments/ink-${chainId}.json`);
}

export function loadDeployment(chainId: number): Deployment {
  const file = deploymentFile(chainId);
  if (!fs.existsSync(file)) {
    throw new Error(`No deployment found at ${file}. Run: npm run deploy:ink`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function explorerFor(chainId: number): string {
  return chainId === INK_SEPOLIA ? INK[INK_SEPOLIA].explorer : INK[INK_MAINNET].explorer;
}
