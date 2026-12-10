// Postgres access for the Cloudflare build (replaces Mongoose/MongoDB).
import { Client } from 'pg';

export type Row = Record<string, any>;

export interface Db {
    q(sql: string, params?: unknown[]): Promise<Row[]>;
    close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bnb_user (
  "_id" text PRIMARY KEY, "type" text NOT NULL DEFAULT 'user', "avatar" text DEFAULT '', "username" text DEFAULT '',
  "email" text UNIQUE, "account" text UNIQUE NOT NULL, "githubId" text, "password" text NOT NULL,
  "disabled" boolean NOT NULL DEFAULT false, "gender" int NOT NULL DEFAULT 0,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS bnb_category (
  "_id" text PRIMARY KEY, "name" text NOT NULL, "order" int NOT NULL DEFAULT 0, "articleCount" int NOT NULL DEFAULT 0,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS bnb_article (
  "_id" text PRIMARY KEY, "title" text NOT NULL, "content" text NOT NULL, "screenshot" text DEFAULT '',
  "category" text NOT NULL, "commentCount" int NOT NULL DEFAULT 0, "viewsCount" int NOT NULL DEFAULT 0,
  "tags" jsonb NOT NULL DEFAULT '[]', "isDeleted" boolean NOT NULL DEFAULT false, "isDraft" boolean NOT NULL DEFAULT false,
  "dayReadings" jsonb NOT NULL DEFAULT '[]',
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS bnb_article_created ON bnb_article ("createdAt" DESC);
CREATE TABLE IF NOT EXISTS bnb_comment (
  "_id" text PRIMARY KEY, "content" text NOT NULL, "parentId" text, "reply" text, "article" text NOT NULL,
  "pass" boolean NOT NULL DEFAULT true, "user" text NOT NULL, "browser" text DEFAULT '', "os" text DEFAULT '', "ip" text DEFAULT '',
  "likes" jsonb NOT NULL DEFAULT '[]',
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS bnb_draft (
  "_id" text PRIMARY KEY, "data" jsonb, "type" text NOT NULL DEFAULT 'article',
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS bnb_loginlog (
  "_id" text PRIMARY KEY, "type" text NOT NULL, "browser" text DEFAULT '', "os" text DEFAULT '', "ip" text DEFAULT '', "user" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS bnb_config ("key" text PRIMARY KEY, "data" jsonb NOT NULL);
`;

export async function openDb(): Promise<Db> {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    const client = new Client({ connectionString });
    await client.connect();
    return {
        async q(sql, params = []) {
            const res = await client.query(sql, params as any[]);
            return res.rows;
        },
        async close() {
            await client.end().catch(() => {});
        },
    };
}

export async function ensureSchema(db: Db) {
    await db.q(SCHEMA);
}
