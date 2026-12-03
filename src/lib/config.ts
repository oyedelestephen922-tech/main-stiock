/**
 * Single place where environment variables are read.
 * Nothing else in the app should touch process.env directly.
 *
 * Next.js inlines NEXT_PUBLIC_* values at build time, so each key
 * must be referenced literally (no dynamic process.env[key]).
 */

import elysiumDeployment from "./contracts/deployed-elysium.json";

const clean = (v: string | undefined) => (v ?? "").trim();

const isAddress = (v: string): v is `0x${string}` => /^0x[a-fA-F0-9]{40}$/.test(v);

const optionalAddress = (v: string | undefined) => {
  const value = clean(v);
  return isAddress(value) ? value : undefined;
};

/** Addresses written by contracts/scripts/elymain/deploy-elysium.ts after deploying to Elysium. */
const elysium = (elysiumDeployment as { contracts?: Record<string, string> }).contracts ?? {};

const provider = clean(process.env.NEXT_PUBLIC_MARKET_DATA_PROVIDER) || "demo";
/** "live" = the built-in /api/market routes (Alpaca keys on the server). "http" = your own API URL. */
const marketApiUrl =
  provider === "live" ? "/api/market" : clean(process.env.NEXT_PUBLIC_MARKET_API_URL).replace(/\/$/, "");

const rawTradable = clean(process.env.NEXT_PUBLIC_TRADABLE_TICKERS);
const defaultTradable = ["TSLA", "NVDA", "AAPL", "PLTR", "META", "GOOGL", "SPY"];

export const config = {
  market: {
    provider: (provider === "http" || provider === "live" ? provider : "demo") as "live" | "http" | "demo",
    apiUrl: marketApiUrl,
  },
  positionsApiUrl: clean(process.env.NEXT_PUBLIC_POSITIONS_API_URL).replace(/\/$/, ""),
  activityApiUrl: clean(process.env.NEXT_PUBLIC_ACTIVITY_API_URL).replace(/\/$/, ""),
  vaultsApiUrl: clean(process.env.NEXT_PUBLIC_VAULTS_API_URL).replace(/\/$/, ""),
  chain: {
    id: Number(clean(process.env.NEXT_PUBLIC_CHAIN_ID)) || 99901,
    name: clean(process.env.NEXT_PUBLIC_CHAIN_NAME) || "Elysium",
    rpcUrl: clean(process.env.NEXT_PUBLIC_RPC_URL) || "https://rpc.montramarkets.xyz",
    explorerUrl: clean(process.env.NEXT_PUBLIC_EXPLORER_URL).replace(/\/$/, "") || "https://elysium.kinetiq.xyz",
    nativeSymbol: clean(process.env.NEXT_PUBLIC_NATIVE_SYMBOL) || "HYPE",
  },
  walletConnectProjectId: clean(process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID),
  contracts: {
    tradeRouter: optionalAddress(process.env.NEXT_PUBLIC_TRADE_ROUTER_ADDRESS) || optionalAddress(elysium.TradeRouter),
    vaultRegistry: optionalAddress(process.env.NEXT_PUBLIC_VAULT_REGISTRY_ADDRESS) || optionalAddress(elysium.Vault),
    oracle: optionalAddress(process.env.NEXT_PUBLIC_ORACLE_ADDRESS) || optionalAddress(elysium.StockOracle),
    usdc: optionalAddress(process.env.NEXT_PUBLIC_USDC_ADDRESS),
    buybackBurn: optionalAddress(elysium.MainBuybackBurn),
    airdrop: optionalAddress(elysium.MainAirdrop),
  },
  mainToken: {
    /** $MAIN launches on Montra; the site deliberately shows no contract address. */
    chainName: "Elysium",
    launchpad: "Montra",
    launchUrl: "https://montramarkets.xyz",
    launchHost: "montramarkets.xyz",
  },
  tradableTickers: rawTradable
    ? rawTradable.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean)
    : defaultTradable,
} as const;

export const isDemoMarketData = config.market.provider === "demo" || !config.market.apiUrl;
