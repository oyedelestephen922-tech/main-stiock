import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const DEPLOYER_PRIVATE_KEY =
  process.env.DEPLOYER_PRIVATE_KEY || "0x0000000000000000000000000000000000000000000000000000000000000001";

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
    robinhoodTestnet: {
      url: process.env.ROBINHOOD_TESTNET_RPC || "https://rpc.testnet.chain.robinhood.com/rpc",
      chainId: 46630,
      accounts: [DEPLOYER_PRIVATE_KEY],
    },
    robinhoodMainnet: {
      url: process.env.ROBINHOOD_MAINNET_RPC || "https://rpc.mainnet.chain.robinhood.com",
      chainId: 4663,
      accounts: [DEPLOYER_PRIVATE_KEY],
    },
    // Elysium (Kinetiq rollup settling to HyperEVM). Gas token: HYPE.
    elysium: {
      url: process.env.ELYSIUM_RPC || "https://rpc.montramarkets.xyz",
      chainId: 99901,
      accounts: [DEPLOYER_PRIVATE_KEY],
    },
    elysiumTestnet: {
      url: process.env.ELYSIUM_TESTNET_RPC || "",
      chainId: 99801,
      accounts: [DEPLOYER_PRIVATE_KEY],
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  sourcify: {
    enabled: true,
  },
  etherscan: {
    apiKey: {
      robinhoodMainnet: "placeholder",
      elysium: "placeholder", // Blockscout needs no key
      elysiumTestnet: "placeholder",
    },
    customChains: [
      {
        network: "robinhoodMainnet",
        chainId: 4663,
        urls: {
          apiURL: "https://robinhoodchain.blockscout.com/api",
          browserURL: "https://robinhoodchain.blockscout.com",
        },
      },
      {
        network: "elysium",
        chainId: 99901,
        urls: {
          apiURL: "https://elysium.kinetiq.xyz/api",
          browserURL: "https://elysium.kinetiq.xyz",
        },
      },
      {
        network: "elysiumTestnet",
        chainId: 99801,
        urls: {
          apiURL: "https://testnet.elysium.kinetiq.xyz/api",
          browserURL: "https://testnet.elysium.kinetiq.xyz",
        },
      },
    ],
  },
};

export default config;
