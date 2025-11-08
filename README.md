# Solana Tools

Tools for working with Solana devnet, including automatic airdrop requesting with rate limiting.

## Setup

Install dependencies:

```bash
npm install
```

## Airdrop Requester

Automatically requests 1 SOL from devnet every 8 hours.

### Usage

Using default wallet (`~/.config/solana/dev.json`):

```bash
npm run airdrop
```

Or with tsx directly:

```bash
tsx airdrop-requester.ts
```

Using a custom wallet:

```bash
tsx airdrop-requester.ts /path/to/your/wallet.json
```

### Features

- **Rate Limiting**: Respects Solana RPC rate limits
  - Max 100 requests per 10 seconds
  - Max 40 requests per single RPC endpoint per 10 seconds
  - Max 40 concurrent connections
  - Max 100 MB data per 30 seconds

- **8-Hour Intervals**: Requests airdrops every 8 hours to respect devnet limits

- **Retry Logic**: On 429 (rate limit) errors:
  - Retries up to 3 times with 30-second delays
  - If all retries fail, waits for the next 8-hour interval
  - Non-429 errors don't trigger retries

- **Error Handling**: Gracefully handles errors and continues running

- **Logging**: Shows current balance, airdrop status, retry attempts, and next scheduled time

### Example Output

**Successful airdrop:**
```
Loading wallet from: /Users/khalil/.config/solana/dev.json
Wallet address: 8xYz...abc123

[1/7/25 3:00:00 PM] Starting airdrop requester...
[1/7/25 3:00:00 PM] Will request 1 SOL every 8 hours
[1/7/25 3:00:00 PM] Retries up to 3 times on rate limit errors
[1/7/25 3:00:00 PM] Press Ctrl+C to stop

[1/7/25 3:00:00 PM] Requesting 1 SOL airdrop...
[1/7/25 3:00:00 PM] Current balance: 5.2345 SOL
[1/7/25 3:00:05 PM] ✅ Airdrop successful! New balance: 6.2345 SOL
[1/7/25 3:00:05 PM] Next airdrop scheduled for: 1/7/25 11:00:05 PM (in 8 hours)
```

**With rate limit retries:**
```
[1/7/25 3:00:00 PM] Requesting 1 SOL airdrop...
[1/7/25 3:00:00 PM] Current balance: 5.2345 SOL
[1/7/25 3:00:01 PM] ❌ Airdrop failed: 429 Too Many Requests
[1/7/25 3:00:01 PM] ⏳ Rate limited (attempt 1/3). Retrying in 30 seconds...
[1/7/25 3:00:31 PM] Requesting 1 SOL airdrop...
[1/7/25 3:00:31 PM] Current balance: 5.2345 SOL
[1/7/25 3:00:35 PM] ✅ Airdrop successful! New balance: 6.2345 SOL
[1/7/25 3:00:35 PM] Next airdrop scheduled for: 1/7/25 11:00:35 PM (in 8 hours)
```

### Stopping

Press `Ctrl+C` to gracefully stop the airdrop requester.

## Mnemonic Balance Checker

Check balances for wallets derived from mnemonic phrases at various derivation paths.

### Usage

1. Create text files with your mnemonic phrases in the `mnemonics/` directory:

```bash
# One mnemonic per file
echo "your twelve or twenty four word mnemonic here" > mnemonics/wallet1.txt
echo "another mnemonic phrase here" > mnemonics/wallet2.txt
```

2. Run the checker:

```bash
npm run check-mnemonics
```

Or with tsx:

```bash
tsx mnemonic-balance-checker.ts
```

### Supported Derivation Paths

The script checks multiple derivation paths commonly used by popular wallets:

- **Solana CLI**: `m/44'/501'/N'/0'` (accounts 0-4)
- **Phantom/Solflare**: `m/44'/501'/N'` (accounts 0-4)
- **Legacy**: `m/501'/0'/N/0` (accounts 0-1)

### Output

Results are saved to `log.json` with the following structure:

```json
{
  "generatedAt": "2025-01-07T...",
  "totalMnemonics": 2,
  "totalChecks": 24,
  "accountsWithBalance": 3,
  "results": [
    {
      "inputTxtFileName": "wallet1.txt",
      "publicKey": "8xYz...abc123",
      "derivationPath": "m/44'/501'/0'/0'",
      "pathDescription": "Solana CLI (account 0)",
      "balance": "5.234567890",
      "balanceLamports": "5234567890",
      "hasBalance": true
    }
  ]
}
```

The console output will show:
- Which mnemonics were processed
- Public keys derived at each path
- Balances found (if any)
- Summary of accounts with balances

## Rate Limiter

The `rate-limiter.ts` module can be imported and used in other scripts:

```typescript
import { rateLimiter } from "./rate-limiter.js";

// Wrap RPC calls with rate limiting
const result = await rateLimiter.execute(
  "endpoint-name",
  async () => yourRpcCall(),
  estimatedDataSize // optional, in bytes
);
```
