import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export interface CreateClientOptions {
  /** Max connections in the pool. */
  max?: number;
  /** Fail fast instead of waiting forever for a free connection (pg's default is 0 = wait forever). */
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
}

/** The database client type the API and its tests pass around. */
export type Db = ReturnType<typeof createPrismaClient>;

/**
 * Create ONE PrismaClient per process. The caller owns the lifecycle (call `$disconnect()` on shutdown)
 * and decides which URL to use, which keeps tests and the API in control of connections.
 */
export function createPrismaClient(connectionString: string, options: CreateClientOptions = {}) {
  const adapter = new PrismaPg({
    connectionString,
    // PrismaPg sends some Date values as offset-free UTC timestamps. Set the
    // session zone before the pool lends each connection to a caller.
    onConnect: async (client) => {
      await client.query("SET TIME ZONE 'UTC'");
    },
    max: options.max ?? 10,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
  });
  return new PrismaClient({ adapter });
}
