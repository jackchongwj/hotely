import { asc, desc } from 'drizzle-orm';

/**
 * Turns `?sort=<key>&dir=asc|desc` into an ORDER BY from a whitelist of columns,
 * so a client can never name an arbitrary column. Unknown keys fall back to the default.
 * `tieBreaker` keeps pages stable when many rows share the sorted value.
 */
export const sortClause = (query, columns, fallbackKey, tieBreaker) => {
  const key = Object.hasOwn(columns, query.sort) ? query.sort : fallbackKey;
  const column = columns[key];
  const direction = query.dir === 'desc' ? desc : asc;
  return tieBreaker ? [direction(column), asc(tieBreaker)] : [direction(column)];
};
