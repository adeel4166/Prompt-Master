import mysql from "mysql2/promise";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import * as schema from "./schema";

export type MySqlAppDatabase = MySql2Database<typeof schema>;

declare global {
  // eslint-disable-next-line no-var
  var __pmMysqlPool: mysql.Pool | undefined;
}

export function isMysqlConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && url.startsWith("mysql://"));
}

export function getMysqlPool(): mysql.Pool | null {
  if (!isMysqlConfigured()) return null;
  if (!globalThis.__pmMysqlPool) {
    globalThis.__pmMysqlPool = mysql.createPool({
      uri: process.env.DATABASE_URL!,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });
  }
  return globalThis.__pmMysqlPool;
}

export function getMysqlDb(): MySqlAppDatabase | null {
  const pool = getMysqlPool();
  if (!pool) return null;
  return drizzle(pool, { schema, mode: "default" });
}
