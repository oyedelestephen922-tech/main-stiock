/**
 * Single place where environment variables are read.
 * Nothing else in the app should touch process.env directly.
 *
 * Next.js inlines NEXT_PUBLIC_* values at build time, so each key
 * must be referenced literally (no dynamic process.env[key]).
 */

import inkDeployment from "./contracts/deployed-ink.json";

const clean = (v: string | undefined) => (v ?? "").trim();

const isAddress = (v: string): v is `0x${string}` => /^0x[a-fA-F0-9]{40}$/.test(v);

const optionalAddress = (v: string | undefined) => {
  const value = clean(v);
  return isAddress(value) ? value : undefined;
};

/** Addresses written by contracts/scripts/mainstocks/deploy-ink.ts (`npm run deploy:ink`). */
const ink = (inkDeployment as { contracts?: Record<string, string> }).contracts ?? {};

const launchUrl = clean(process.env.NEXT_PUBLIC_MAIN_LAUNCH_URL).replace(/\/$/, "");
const launchHost = (() => {
  try {
    return launchUrl ? new URL(launchUrl).host.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
})();

const provider = clean(process.env.NEXT_PUBLIC_MARKET_DATA_PROVIDER) || "demo";
/** "live" = the built-in /api/market routes (Alpaca keys on the server). "http" = your own API URL. */
const marketApiUrl =
  provider === "live" ? "/api/market" : clean(process.env.NEXT_PUBLIC_MARKET_API_URL).replace(/\/$/, "");

const rawTradable = clean(process.env.NEXT_PUBLIC_TRADABLE_TICKERS);
const defaultTradable = ["TSLA", "NVDA", "AAPL", "PLTR", "META", "GOOGL", "SPY"];

/** Public address of the site. Apex mainstock.lol redirects here (set on Vercel). */
const siteUrl = (clean(process.env.NEXT_PUBLIC_SITE_URL) || "https://www.mainstock.lol").replace(/\/$/, "");

export const config = {
  siteUrl,
  market: {
    provider: (provider === "http" || provider === "live" ? provider : "demo") as "live" | "http" | "demo",
    apiUrl: marketApiUrl,
  },
  positionsApiUrl: clean(process.env.NEXT_PUBLIC_POSITIONS_API_URL).replace(/\/$/, ""),
  activityApiUrl: clean(process.env.NEXT_PUBLIC_ACTIVITY_API_URL).replace(/\/$/, ""),
  vaultsApiUrl: clean(process.env.NEXT_PUBLIC_VAULTS_API_URL).replace(/\/$/, ""),
  chain: {
    id: Number(clean(process.env.NEXT_PUBLIC_CHAIN_ID)) || 57073,
    name: clean(process.env.NEXT_PUBLIC_CHAIN_NAME) || "Ink",
    rpcUrl: clean(process.env.NEXT_PUBLIC_RPC_URL) || "https://rpc-gel.inkonchain.com",
    explorerUrl: clean(process.env.NEXT_PUBLIC_EXPLORER_URL).replace(/\/$/, "") || "https://explorer.inkonchain.com",
    nativeSymbol: clean(process.env.NEXT_PUBLIC_NATIVE_SYMBOL) || "ETH",
  },
  walletConnectProjectId: clean(process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID),
  contracts: {
    tradeRouter: optionalAddress(process.env.NEXT_PUBLIC_TRADE_ROUTER_ADDRESS) || optionalAddress(ink.TradeRouter),
    vaultRegistry: optionalAddress(process.env.NEXT_PUBLIC_VAULT_REGISTRY_ADDRESS) || optionalAddress(ink.Vault),
    oracle: optionalAddress(process.env.NEXT_PUBLIC_ORACLE_ADDRESS) || optionalAddress(ink.StockOracle),
    usdc: optionalAddress(process.env.NEXT_PUBLIC_USDC_ADDRESS),
    buybackBurn: optionalAddress(ink.MainBuybackBurn),
    airdrop: optionalAddress(ink.MainAirdrop),
  },
  mainToken: {
    /** $MAIN is coming to Ink. The site deliberately shows no contract address. */
    chainName: "Ink",
    /** Optional: set NEXT_PUBLIC_MAIN_LAUNCHPAD / NEXT_PUBLIC_MAIN_LAUNCH_URL once the launchpad is chosen. */
    launchpad: clean(process.env.NEXT_PUBLIC_MAIN_LAUNCHPAD) || launchHost,
    launchUrl,
    launchHost,
  },
  tradableTickers: rawTradable
    ? rawTradable.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean)
    : defaultTradable,
} as const;

export const isDemoMarketData = config.market.provider === "demo" || !config.market.apiUrl;
