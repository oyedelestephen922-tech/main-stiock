import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

/**
 * MainStocks contracts — Ink (Kraken's OP Stack L2). Gas is paid in ETH.
 *
 * Keys live only in contracts/.env on your own computer. Create them with:
 *   npm run new wallet
 */
const normalizeKey = (k?: string) => {
  const v = (k ?? "").trim();
  if (!v) return undefined;
  return v.startsWith("0x") ? v : `0x${v}`;
};

const deployerKey = normalizeKey(process.env.DEPLOYER_PRIVATE_KEY);
const accounts = deployerKey ? [deployerKey] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {},
    ink: {
      url: process.env.INK_RPC || "https://rpc-gel.inkonchain.com",
      chainId: 57073,
      accounts,
    },
    inkSepolia: {
      url: process.env.INK_SEPOLIA_RPC || "https://rpc-gel-sepolia.inkonchain.com",
      chainId: 763373,
      accounts,
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  sourcify: {
    enabled: false,
  },
  // Ink's explorers are Blockscout: no API key is needed, any placeholder works.
  etherscan: {
    apiKey: {
      ink: "blockscout",
      inkSepolia: "blockscout",
    },
    customChains: [
      {
        network: "ink",
        chainId: 57073,
        urls: {
          apiURL: "https://explorer.inkonchain.com/api",
          browserURL: "https://explorer.inkonchain.com",
        },
      },
      {
        network: "inkSepolia",
        chainId: 763373,
        urls: {
          apiURL: "https://explorer-sepolia.inkonchain.com/api",
          browserURL: "https://explorer-sepolia.inkonchain.com",
        },
      },
    ],
  },
};

export default config;
