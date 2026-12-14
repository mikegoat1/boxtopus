// Public API of @boxtopus/db. Consumers import from "@boxtopus/db" and never reach into ./generated directly.
export * from "./generated/prisma/client.js"; // PrismaClient, Prisma namespace, model types, enums
export { createPrismaClient } from "./client.js";
export type { CreateClientOptions, Db } from "./client.js";
