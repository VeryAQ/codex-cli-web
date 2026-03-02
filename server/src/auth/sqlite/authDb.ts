import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { applyAuthSchema } from "./schema";

/**
 * 认证数据库句柄与事务工具。
 */
export type AuthDb = {
  db: Database.Database;
  runInTransaction: <T>(callback: () => T) => T;
};

/**
 * 创建认证数据库连接所需参数。
 */
export type CreateAuthDbOptions = {
  dbPath: string;
};

/**
 * 创建并初始化认证数据库连接。
 */
export function createAuthDb(options: CreateAuthDbOptions): AuthDb {
  const normalizedDbPath = path.resolve(String(options.dbPath ?? "").trim());
  if (!normalizedDbPath) throw new Error("auth dbPath is required");

  const dbDirPath = path.dirname(normalizedDbPath);
  fs.mkdirSync(dbDirPath, { recursive: true });

  const db = new Database(normalizedDbPath);
  applyAuthSchema(db);

  const transaction = db.transaction((callback: () => unknown) => callback());
  const runInTransaction = <T>(callback: () => T): T => transaction(callback) as T;
  return { db, runInTransaction };
}
