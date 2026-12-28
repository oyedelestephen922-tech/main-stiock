#!/usr/bin/env node
/**
 * MainStocks — create fresh wallets for deploying on Ink.
 *
 *   npm run new wallet        (or: npm run new-wallet)
 *
 * Runs entirely on your computer. It creates two brand-new wallets:
 *   - DEPLOYER: deploys and owns the contracts (needs ETH on Ink for gas)
 *   - KEEPER:   runs buybacks / oracle updates (needs a little ETH on Ink)
 * and writes their private keys into contracts/.env. Keys are never printed or sent anywhere.
 *
 * If contracts/.env already holds keys, the old file is copied to .env.backup-<time> first,
 * so no existing key is ever lost.
 */
const fs = require("fs");
const path = require("path");
const { Wallet } = require("ethers");

const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env");
const examplePath = path.join(root, ".env.example");

const args = process.argv.slice(2).map((a) => a.toLowerCase());
if (args.length && !["wallet", "wallets", "--force"].includes(args[0])) {
  console.error(`Unknown command "${args.join(" ")}". Use: npm run new wallet`);
  process.exit(1);
}

function setVar(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^\\s*${key}\\s*=.*$`, "m");
  if (re.test(text)) return text.replace(re, line);
  return (text.endsWith("\n") || text === "" ? text : text + "\n") + line + "\n";
}

function readVar(text, key) {
  const m = text.match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)\\s*$`, "m"));
  return m ? m[1].trim() : "";
}

let text = fs.existsSync(envPath)
  ? fs.readFileSync(envPath, "utf8")
  : fs.existsSync(examplePath)
    ? fs.readFileSync(examplePath, "utf8")
    : "";

const hadKeys = readVar(text, "DEPLOYER_PRIVATE_KEY") || readVar(text, "KEEPER_PRIVATE_KEY");
let backupName = "";
if (fs.existsSync(envPath) && hadKeys) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  backupName = `.env.backup-${stamp}`;
  fs.copyFileSync(envPath, path.join(root, backupName));
}

const deployer = Wallet.createRandom();
const keeper = Wallet.createRandom();

text = setVar(text, "DEPLOYER_PRIVATE_KEY", deployer.privateKey);
text = setVar(text, "DEPLOYER_ADDRESS", deployer.address);
text = setVar(text, "KEEPER_PRIVATE_KEY", keeper.privateKey);
text = setVar(text, "KEEPER_ADDRESS", keeper.address);

fs.writeFileSync(envPath, text, { mode: 0o600 });
try {
  fs.chmodSync(envPath, 0o600);
} catch {
  /* Windows: permissions are managed by the OS */
}

// Sanity check: what was written really is these wallets.
const check = fs.readFileSync(envPath, "utf8");
if (
  new Wallet(readVar(check, "DEPLOYER_PRIVATE_KEY")).address !== deployer.address ||
  new Wallet(readVar(check, "KEEPER_PRIVATE_KEY")).address !== keeper.address
) {
  console.error("Something went wrong writing contracts/.env — nothing should be funded. Run again.");
  process.exit(1);
}

const line = "─".repeat(62);
console.log(`\n${line}`);
console.log(" MainStocks — new Ink wallets created");
console.log(line);
console.log(` Deployer : ${deployer.address}`);
console.log(` Keeper   : ${keeper.address}`);
console.log(line);
console.log(` Private keys saved to: ${envPath}`);
if (backupName) console.log(` Your previous .env was kept as: ${backupName}`);
console.log(`
 Next:
  1. Back up both keys NOW: open contracts/.env, copy each private key
     into a password manager, or import it into MetaMask / Rabby.
     Anyone with these keys controls the wallets. Never share or commit them.
  2. Send ETH on Ink to the deployer (≈0.005 ETH covers every contract)
     and a little to the keeper (≈0.001 ETH).
  3. npm run balance:ink        check both wallets are funded
  4. npm run deploy:ink         deploy everything to Ink
  5. npm run verify:ink         verify everything on explorer.inkonchain.com
${line}\n`);
