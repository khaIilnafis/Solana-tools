/**
 * Solana RPC Rate Limiter
 *
 * Enforces the following rate limits:
 * - Maximum 100 requests per 10 seconds per IP
 * - Maximum 40 requests per 10 seconds per IP for a single RPC
 * - Maximum 40 concurrent connections per IP
 * - Maximum 40 connection rate per 10 seconds per IP
 * - Maximum 100 MB data per 30 seconds
 */

export interface RateLimiterConfig {
  maxRequestsPer10s?: number;
  maxRequestsPerRpcPer10s?: number;
  maxConcurrentConnections?: number;
  maxConnectionRatePer10s?: number;
  maxDataPer30s?: number; // in bytes
}

interface RequestRecord {
  timestamp: number;
  endpoint: string;
  dataSize: number;
}

export class SolanaRateLimiter {
  private readonly maxRequestsPer10s: number;
  private readonly maxRequestsPerRpcPer10s: number;
  private readonly maxConcurrentConnections: number;
  private readonly maxConnectionRatePer10s: number;
  private readonly maxDataPer30s: number;

  private requests: RequestRecord[] = [];
  private connections: Set<string> = new Set();
  private connectionTimestamps: number[] = [];

  constructor(config: RateLimiterConfig = {}) {
    this.maxRequestsPer10s = config.maxRequestsPer10s ?? 100;
    this.maxRequestsPerRpcPer10s = config.maxRequestsPerRpcPer10s ?? 40;
    this.maxConcurrentConnections = config.maxConcurrentConnections ?? 40;
    this.maxConnectionRatePer10s = config.maxConnectionRatePer10s ?? 40;
    this.maxDataPer30s = config.maxDataPer30s ?? 100 * 1024 * 1024; // 100 MB
  }

  /**
   * Clean up old records outside the tracking windows
   */
  private cleanup() {
    const now = Date.now();

    // Clean requests older than 30 seconds (for data tracking)
    this.requests = this.requests.filter(r => now - r.timestamp < 30000);

    // Clean connection timestamps older than 10 seconds
    this.connectionTimestamps = this.connectionTimestamps.filter(
      t => now - t < 10000
    );
  }

  /**
   * Get the number of requests in the last 10 seconds
   */
  private getRequestCountLast10s(): number {
    const now = Date.now();
    return this.requests.filter(r => now - r.timestamp < 10000).length;
  }

  /**
   * Get the number of requests for a specific endpoint in the last 10 seconds
   */
  private getEndpointRequestCountLast10s(endpoint: string): number {
    const now = Date.now();
    return this.requests.filter(
      r => now - r.timestamp < 10000 && r.endpoint === endpoint
    ).length;
  }

  /**
   * Get the total data transferred in the last 30 seconds
   */
  private getDataUsageLast30s(): number {
    const now = Date.now();
    return this.requests
      .filter(r => now - r.timestamp < 30000)
      .reduce((sum, r) => sum + r.dataSize, 0);
  }

  /**
   * Calculate delay needed before making a request
   */
  private async calculateDelay(endpoint: string, estimatedDataSize: number = 1024): Promise<number> {
    this.cleanup();

    const delays: number[] = [];

    // Check total requests per 10 seconds
    const totalRequests = this.getRequestCountLast10s();
    if (totalRequests >= this.maxRequestsPer10s) {
      const oldestRequest = this.requests
        .filter(r => Date.now() - r.timestamp < 10000)
        .sort((a, b) => a.timestamp - b.timestamp)[0];
      if (oldestRequest) {
        delays.push(10000 - (Date.now() - oldestRequest.timestamp) + 100);
      }
    }

    // Check endpoint-specific requests per 10 seconds
    const endpointRequests = this.getEndpointRequestCountLast10s(endpoint);
    if (endpointRequests >= this.maxRequestsPerRpcPer10s) {
      const oldestEndpointRequest = this.requests
        .filter(r => Date.now() - r.timestamp < 10000 && r.endpoint === endpoint)
        .sort((a, b) => a.timestamp - b.timestamp)[0];
      if (oldestEndpointRequest) {
        delays.push(10000 - (Date.now() - oldestEndpointRequest.timestamp) + 100);
      }
    }

    // Check concurrent connections
    if (this.connections.size >= this.maxConcurrentConnections) {
      delays.push(1000); // Wait 1 second and retry
    }

    // Check connection rate per 10 seconds
    if (this.connectionTimestamps.length >= this.maxConnectionRatePer10s) {
      const oldestConnection = this.connectionTimestamps
        .filter(t => Date.now() - t < 10000)
        .sort((a, b) => a - b)[0];
      if (oldestConnection) {
        delays.push(10000 - (Date.now() - oldestConnection) + 100);
      }
    }

    // Check data usage per 30 seconds
    const currentDataUsage = this.getDataUsageLast30s();
    if (currentDataUsage + estimatedDataSize > this.maxDataPer30s) {
      const oldestDataRequest = this.requests
        .filter(r => Date.now() - r.timestamp < 30000)
        .sort((a, b) => a.timestamp - b.timestamp)[0];
      if (oldestDataRequest) {
        delays.push(30000 - (Date.now() - oldestDataRequest.timestamp) + 100);
      }
    }

    return delays.length > 0 ? Math.max(...delays) : 0;
  }

  /**
   * Execute a function with rate limiting
   */
  async execute<T>(
    endpoint: string,
    fn: () => Promise<T>,
    estimatedDataSize: number = 1024
  ): Promise<T> {
    // Wait if necessary
    const delay = await this.calculateDelay(endpoint, estimatedDataSize);
    if (delay > 0) {
      console.log(`Rate limit approaching for ${endpoint}, waiting ${delay}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }

    // Track connection start
    const connectionId = `${endpoint}-${Date.now()}-${Math.random()}`;
    this.connections.add(connectionId);
    this.connectionTimestamps.push(Date.now());

    try {
      // Execute the function
      const result = await fn();

      // Estimate response size (rough estimation)
      const actualDataSize = estimatedDataSize;

      // Record the request
      this.requests.push({
        timestamp: Date.now(),
        endpoint,
        dataSize: actualDataSize,
      });

      return result;
    } finally {
      // Track connection end
      this.connections.delete(connectionId);
    }
  }

  /**
   * Execute multiple functions with rate limiting in sequence
   */
  async executeMany<T>(
    endpoint: string,
    fns: (() => Promise<T>)[],
    estimatedDataSize: number = 1024
  ): Promise<T[]> {
    const results: T[] = [];
    for (const fn of fns) {
      const result = await this.execute(endpoint, fn, estimatedDataSize);
      results.push(result);
    }
    return results;
  }

  /**
   * Get current rate limit status
   */
  getStatus() {
    this.cleanup();
    return {
      requestsLast10s: this.getRequestCountLast10s(),
      maxRequestsPer10s: this.maxRequestsPer10s,
      concurrentConnections: this.connections.size,
      maxConcurrentConnections: this.maxConcurrentConnections,
      connectionRateLast10s: this.connectionTimestamps.filter(
        t => Date.now() - t < 10000
      ).length,
      maxConnectionRatePer10s: this.maxConnectionRatePer10s,
      dataUsageLast30s: this.getDataUsageLast30s(),
      maxDataPer30s: this.maxDataPer30s,
    };
  }
}

// Export a singleton instance for convenience
export const rateLimiter = new SolanaRateLimiter();