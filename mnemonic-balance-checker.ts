#!/usr/bin/env tsx

/**
 * Mnemonic Balance Checker
 *
 * Scans mnemonic files and checks balances at various derivation paths.
 * Creates a log.json file with results.
 *
 * Usage:
 *   tsx mnemonic-balance-checker.ts
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import os from "os";
import { createSolanaClient, LAMPORTS_PER_SOL, address } from "gill";
import * as bip39 from "bip39";
import { derivePath } from "ed25519-hd-key";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { rateLimiter } from "./rate-limiter.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration
const RPC_URL = "https://api.devnet.solana.com";
const MNEMONICS_DIR = path.join(__dirname, "mnemonics");
const OUTPUT_FILE = path.join(__dirname, "log.json");
const SOLANA_CONFIG_DIR = path.join(os.homedir(), ".config", "solana");

// Common Solana derivation paths
// See: https://docs.solana.com/wallet-guide/paper-wallet#hierarchical-derivation
const DERIVATION_PATHS = [
  // Solana CLI default (with hardened change and address_index)
  { path: "m/44'/501'/0'/0'", description: "Solana CLI (account 0)" },
  { path: "m/44'/501'/1'/0'", description: "Solana CLI (account 1)" },
  { path: "m/44'/501'/2'/0'", description: "Solana CLI (account 2)" },
  { path: "m/44'/501'/3'/0'", description: "Solana CLI (account 3)" },
  { path: "m/44'/501'/4'/0'", description: "Solana CLI (account 4)" },

  // Phantom, Solflare style (no hardened change/address)
  { path: "m/44'/501'/0'", description: "Phantom/Solflare (account 0)" },
  { path: "m/44'/501'/1'", description: "Phantom/Solflare (account 1)" },
  { path: "m/44'/501'/2'", description: "Phantom/Solflare (account 2)" },
  { path: "m/44'/501'/3'", description: "Phantom/Solflare (account 3)" },
  { path: "m/44'/501'/4'", description: "Phantom/Solflare (account 4)" },

  // Alternative patterns
  { path: "m/44'/501'/0'/0'/0'", description: "Alternative (0/0/0)" },
  { path: "m/44'/501'/0'/0'/1'", description: "Alternative (0/0/1)" },

  // Ledger-style paths
  { path: "m/44'/501'/0'", description: "Ledger (account 0)" },
  { path: "m/44'/501'/1'", description: "Ledger (account 1)" },
];

interface BalanceResult {
  inputTxtFileName: string;
  publicKey: string;
  derivationPath: string;
  pathDescription: string;
  balance: string; // in SOL
  balanceLamports: string;
  hasBalance: boolean;
  keypairFilePath?: string; // Path to saved keypair file if balance found
}

/**
 * Derive a keypair from a mnemonic at a specific derivation path
 */
function deriveKeypairFromMnemonic(mnemonic: string, derivationPath: string): { publicKey: string; secretKey: Uint8Array } {
  // Convert mnemonic to seed
  const seed = bip39.mnemonicToSeedSync(mnemonic);

  // Derive the path
  const derivedSeed = derivePath(derivationPath, seed.toString("hex")).key;

  // Generate keypair from derived seed
  const keypair = nacl.sign.keyPair.fromSeed(derivedSeed);

  // Convert public key to base58
  const publicKeyBase58 = bs58.encode(keypair.publicKey);

  return {
    publicKey: publicKeyBase58,
    secretKey: keypair.secretKey,
  };
}

/**
 * Save keypair to ~/.config/solana directory
 * Returns the path where the keypair was saved
 */
function saveKeypair(publicKey: string, secretKey: Uint8Array): string {
  // Ensure the .config/solana directory exists
  if (!fs.existsSync(SOLANA_CONFIG_DIR)) {
    fs.mkdirSync(SOLANA_CONFIG_DIR, { recursive: true });
  }

  // Create filename from truncated public key (first 8 characters)
  const truncatedKey = publicKey.substring(0, 8);
  const filename = `${truncatedKey}.json`;
  const filepath = path.join(SOLANA_CONFIG_DIR, filename);

  // Convert secretKey to array of numbers (Solana keypair format)
  const keypairArray = Array.from(secretKey);

  // Write keypair to file
  fs.writeFileSync(filepath, JSON.stringify(keypairArray));

  return filepath;
}

/**
 * Check balance for a public key
 */
async function checkBalance(
  client: ReturnType<typeof createSolanaClient>,
  publicKey: string
): Promise<{ balance: string; balanceLamports: string }> {
  try {
    const pubkey = address(publicKey);

    const result = await rateLimiter.execute(
      "getBalance",
      async () => client.rpc.getBalance(pubkey).send(),
      1024
    );

    const balanceLamports = result.value.toString();
    const balance = (Number(result.value) / LAMPORTS_PER_SOL).toFixed(9);

    return { balance, balanceLamports };
  } catch (error) {
    console.error(`Error checking balance for ${publicKey}:`, error);
    return { balance: "0", balanceLamports: "0" };
  }
}

/**
 * Process a single mnemonic file
 */
async function processMnemonicFile(
  client: ReturnType<typeof createSolanaClient>,
  filePath: string,
  fileName: string
): Promise<BalanceResult[]> {
  console.log(`\nProcessing: ${fileName}`);

  // Read mnemonic from file
  const mnemonic = fs.readFileSync(filePath, "utf-8").trim();

  // Validate mnemonic
  if (!bip39.validateMnemonic(mnemonic)) {
    console.error(`  ❌ Invalid mnemonic in ${fileName}`);
    return [];
  }

  console.log(`  ✓ Valid mnemonic (${mnemonic.split(" ").length} words)`);

  const results: BalanceResult[] = [];

  // Check each derivation path
  for (const { path: derivationPath, description } of DERIVATION_PATHS) {
    try {
      // Derive keypair
      const { publicKey, secretKey } = deriveKeypairFromMnemonic(mnemonic, derivationPath);

      console.log(`  Checking ${description} (${derivationPath}): ${publicKey}`);

      // Check balance
      const { balance, balanceLamports } = await checkBalance(client, publicKey);

      const hasBalance = Number(balanceLamports) > 0;

      let keypairFilePath: string | undefined;

      if (hasBalance) {
        console.log(`    💰 Balance found: ${balance} SOL`);

        // Save keypair to ~/.config/solana
        keypairFilePath = saveKeypair(publicKey, secretKey);
        console.log(`    💾 Keypair saved to: ${keypairFilePath}`);
      }

      results.push({
        inputTxtFileName: fileName,
        publicKey,
        derivationPath,
        pathDescription: description,
        balance,
        balanceLamports,
        hasBalance,
        keypairFilePath,
      });

      // Small delay between checks to be nice to the RPC
      await new Promise(resolve => setTimeout(resolve, 100));
    } catch (error) {
      console.error(`  ❌ Error deriving key at ${derivationPath}:`, error);
    }
  }

  return results;
}

/**
 * Main function
 */
async function main() {
  console.log("Solana Mnemonic Balance Checker");
  console.log("================================\n");

  // Check if mnemonics directory exists
  if (!fs.existsSync(MNEMONICS_DIR)) {
    console.error(`❌ Mnemonics directory not found: ${MNEMONICS_DIR}`);
    console.log("\nCreating directory...");
    fs.mkdirSync(MNEMONICS_DIR, { recursive: true });
    console.log(`✓ Created: ${MNEMONICS_DIR}`);
    console.log("\nPlease add your mnemonic .txt files to this directory and run again.");
    return;
  }

  // Get all .txt files
  const files = fs.readdirSync(MNEMONICS_DIR).filter(f => f.endsWith(".txt"));

  if (files.length === 0) {
    console.log(`No .txt files found in: ${MNEMONICS_DIR}`);
    console.log("\nPlease add your mnemonic .txt files (one mnemonic per file) and run again.");
    return;
  }

  console.log(`Found ${files.length} mnemonic file(s)\n`);

  // Create Solana client
  const client = createSolanaClient({ urlOrMoniker: RPC_URL });

  // Process all files
  const allResults: BalanceResult[] = [];

  for (const file of files) {
    const filePath = path.join(MNEMONICS_DIR, file);
    const results = await processMnemonicFile(client, filePath, file);
    allResults.push(...results);
  }

  // Write results to log.json
  console.log(`\nWriting results to: ${OUTPUT_FILE}`);

  const withBalance = allResults.filter(r => r.hasBalance);
  const withoutBalance = allResults.filter(r => !r.hasBalance);

  const output = {
    generatedAt: new Date().toISOString(),
    totalMnemonics: files.length,
    totalChecks: allResults.length,
    accountsWithBalance: withBalance.length,
    accountsWithoutBalance: withoutBalance.length,
    resultsWithBalance: withBalance,
    resultsWithoutBalance: withoutBalance,
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));

  console.log(`✓ Complete!`);
  console.log(`\nSummary:`);
  console.log(`  Mnemonics processed: ${files.length}`);
  console.log(`  Total checks: ${allResults.length}`);
  console.log(`  Accounts with balance: ${output.accountsWithBalance}`);
  console.log(`  Accounts without balance: ${output.accountsWithoutBalance}`);

  // Show accounts with balances
  if (withBalance.length > 0) {
    console.log(`\nAccounts with balances:`);
    for (const result of withBalance) {
      console.log(`  📁 ${result.inputTxtFileName}`);
      console.log(`     ${result.publicKey}`);
      console.log(`     ${result.pathDescription} (${result.derivationPath})`);
      console.log(`     💰 ${result.balance} SOL`);
      console.log(`     💾 Keypair saved to: ${result.keypairFilePath}\n`);
    }
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});