import type { Pool, PoolClient } from 'pg';

/** The pool, or one connection inside a transaction. */
export type Queryable = Pick<Pool | PoolClient, 'query'>;
