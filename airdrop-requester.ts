#!/usr/bin/env tsx

/**
 * Solana Devnet Airdrop Requester
 *
 * Requests 1 SOL from devnet every 8 hours.
 * Uses rate limiting to respect RPC limits.
 * Retries up to 3 times on 429 errors before waiting for next interval.
 *
 * Usage:
 *   tsx airdrop-requester.ts [wallet-path]
 *
 * If no wallet path is provided, uses ~/.config/solana/id.json
 */

import fs from "fs";
import path from "path";
import {
  airdropFactory,
  createSolanaClient,
  lamports,
  LAMPORTS_PER_SOL,
  SolanaClient,
  type Address,
  type KeyPairSigner,
} from "gill";
import { loadKeypairSignerFromFile } from "gill/node";
import { rateLimiter } from "./rate-limiter.js";

// Configuration
const RPC_URL = "https://api.devnet.solana.com";
const AIRDROP_AMOUNT_SOL = 1;
const INTERVAL_MS = 8 * 60 * 60 * 1000; // 8 hours
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 30 * 1000; // 30 seconds between retries

// Sleep helper
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Format timestamp for logging
function formatTimestamp(): string {
  return new Date().toLocaleString();
}

// Format SOL amount
function formatSol(lamports: bigint): string {
  return (Number(lamports) / LAMPORTS_PER_SOL).toFixed(4);
}

async function requestAirdrop(
  client: SolanaClient,
  wallet: KeyPairSigner
): Promise<boolean> {
  try {
    console.log(`[${formatTimestamp()}] Requesting ${AIRDROP_AMOUNT_SOL} SOL airdrop...`);

    // Get balance before
    const balanceBefore = await rateLimiter.execute(
      "getBalance",
      async () => client.rpc.getBalance(wallet.address).send(),
      1024
    );

    console.log(`[${formatTimestamp()}] Current balance: ${formatSol(balanceBefore.value)} SOL`);

    // Request airdrop with rate limiting
    await rateLimiter.execute(
      "airdrop",
      async () =>
        airdropFactory(client)({
          commitment: "confirmed",
          lamports: lamports(BigInt(AIRDROP_AMOUNT_SOL * LAMPORTS_PER_SOL)),
          recipientAddress: wallet.address,
        }),
      10 * 1024
    );

    // Get balance after
    const balanceAfter = await rateLimiter.execute(
      "getBalance",
      async () => client.rpc.getBalance(wallet.address).send(),
      1024
    );

    console.log(
      `[${formatTimestamp()}] ✅ Airdrop successful! New balance: ${formatSol(balanceAfter.value)} SOL`
    );
    return true;
  } catch (error) {
    if (error instanceof Error) {
      console.error(`[${formatTimestamp()}] ❌ Airdrop failed: ${error.message}`);

      // Check if it's a rate limit error
      if (error.message.includes("429") || error.message.includes("Too Many Requests")) {
        throw new Error("RATE_LIMITED");
      }
    } else {
      console.error(`[${formatTimestamp()}] ❌ Unknown error:`, error);
    }
    return false;
  }
}

async function requestAirdropWithRetry(
  client: SolanaClient,
  wallet: KeyPairSigner
): Promise<void> {
  let attempt = 0;

  while (attempt <= MAX_RETRIES) {
    try {
      const success = await requestAirdrop(client, wallet);
      if (success) {
        return;
      }

      // If it failed but not due to rate limiting, don't retry
      break;
    } catch (error) {
      if (error instanceof Error && error.message === "RATE_LIMITED") {
        attempt++;
        if (attempt <= MAX_RETRIES) {
          console.log(`[${formatTimestamp()}] ⏳ Rate limited (attempt ${attempt}/${MAX_RETRIES}). Retrying in ${RETRY_DELAY_MS / 1000} seconds...`);
          await sleep(RETRY_DELAY_MS);
        } else {
          console.log(`[${formatTimestamp()}] ⏳ Rate limited after ${MAX_RETRIES} retries. Waiting for next 8-hour interval.`);
        }
      } else {
        break;
      }
    }
  }
}

async function main() {
  // Parse command line arguments
  const args = process.argv.slice(2);
  const walletPath = args[0] || path.resolve(
    process.env.HOME || "~",
    ".config/solana/id.json"
  );

  // Validate wallet file exists
  if (!fs.existsSync(walletPath)) {
    console.error(`❌ Wallet file not found at: ${walletPath}`);
    console.error(`Usage: tsx airdrop-requester.ts [wallet-path]`);
    process.exit(1);
  }

  // Load wallet
  console.log(`Loading wallet from: ${walletPath}`);
  const wallet = await loadKeypairSignerFromFile(walletPath);
  console.log(`Wallet address: ${wallet.address.toString()}`);
  console.log();

  // Create Solana client
  const client = createSolanaClient({ urlOrMoniker: RPC_URL });

  // Initial airdrop
  console.log(`[${formatTimestamp()}] Starting airdrop requester...`);
  console.log(`[${formatTimestamp()}] Will request ${AIRDROP_AMOUNT_SOL} SOL every 8 hours`);
  console.log(`[${formatTimestamp()}] Retries up to ${MAX_RETRIES} times on rate limit errors`);
  console.log(`[${formatTimestamp()}] Press Ctrl+C to stop`);
  console.log();

  await requestAirdropWithRetry(client, wallet);

  // Schedule regular airdrops
  let running = true;

  const scheduleNext = () => {
    if (!running) return;

    const nextTime = new Date(Date.now() + INTERVAL_MS);
    const hoursUntilNext = INTERVAL_MS / (60 * 60 * 1000);
    console.log(
      `[${formatTimestamp()}] Next airdrop scheduled for: ${nextTime.toLocaleString()} (in ${hoursUntilNext} hours)`
    );
    console.log();

    setTimeout(async () => {
      await requestAirdropWithRetry(client, wallet);
      scheduleNext();
    }, INTERVAL_MS);
  };

  // Handle graceful shutdown
  process.on("SIGINT", () => {
    console.log();
    console.log(`[${formatTimestamp()}] 🛑 Stopping airdrop requester...`);
    running = false;
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    console.log();
    console.log(`[${formatTimestamp()}] 🛑 Stopping airdrop requester...`);
    running = false;
    process.exit(0);
  });

  scheduleNext();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});