import { Pool, PoolConfig, PoolClient, QueryResult, QueryResultRow } from 'pg';
import * as pg from 'pg';

// Extend PoolClient with helper methods
declare module 'pg' {
  interface PoolClient {
    queryOne<T extends QueryResultRow = any>(text: string, params?: any[]): Promise<T | null>;
  }
}

// Get database configuration from environment variables
const poolConfig: PoolConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  database: process.env.DB_NAME || 'voxyz',
  user: process.env.DB_USER || 'voxyz',
  password: process.env.DB_PASSWORD || '',
  max: parseInt(process.env.DB_POOL_MAX || '20', 10),
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT_MS || '30000', 10),
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT_MS || '5000', 10),
};

// Create the connection pool
const pool = new Pool(poolConfig);

// Extend PoolClient prototype with helper methods - runtime only
// Type declarations are in the module augmentation above
const pgModule = pg as any;
const originalQuery = pgModule.PoolClient?.prototype?.query;
if (originalQuery) {
  pgModule.PoolClient.prototype.queryOne = async function<T extends QueryResultRow = any>(
    text: string,
    params?: any[]
  ): Promise<T | null> {
    const result: QueryResult<T> = await originalQuery.call(this, text, params);
    return result.rows.length > 0 ? result.rows[0] ?? null : null;
  };
}

// Log connection errors
pool.on('error', (err: Error) => {
  console.error('Unexpected error on idle client', err);
  process.exit(-1);
});

/**
 * Execute a SQL query and return all rows
 */
export async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    console.log('Executed query', { text: text.substring(0, 50), duration, rows: res.rowCount });
    return res.rows as T[];
  } catch (error) {
    console.error('Query error', { text: text.substring(0, 50), error });
    throw error;
  }
}

/**
 * Execute a query and return a single row, or null if no rows found
 */
export async function queryOne<T = any>(text: string, params?: any[]): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows.length > 0 ? rows[0]! : null;
}

/**
 * Execute a query and return the first value of the first row, or null
 */
export async function queryValue<T = any>(text: string, params?: any[]): Promise<T | null> {
  const row = await queryOne<Record<string, T>>(text, params);
  if (!row) return null;
  const keys = Object.keys(row);
  return keys.length > 0 ? row[keys[0]!] ?? null : null;
}

/**
 * Get a client from the pool for transactions
 */
export async function getClient() {
  const client = await pool.connect();
  return client;
}

/**
 * Execute a query using a client and return all rows
 */
export async function clientQuery<T = any>(client: any, text: string, params?: any[]): Promise<T[]> {
  const res = await client.query(text, params);
  return res.rows as T[];
}

/**
 * Execute a query using a client and return a single row, or null if no rows found
 */
export async function clientQueryOne<T = any>(client: any, text: string, params?: any[]): Promise<T | null> {
  const rows = await clientQuery<T>(client, text, params);
  return rows.length > 0 ? rows[0]! : null;
}

/**
 * Close the pool gracefully
 */
export async function closePool() {
  await pool.end();
  console.log('Database pool closed');
}

export default pool;
