import type { PayloadRequest } from 'payload'

type Task = () => unknown
type Results<T extends readonly Task[]> = { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }

/**
 * `Promise.all` for queries that pass `req`. Inside a transaction (any create, update or delete)
 * every query with that `req` goes through the transaction's one Postgres client, and firing several
 * at once on one client is deprecated in pg (a warning in logs now, an error in pg@9) — so they run
 * one after another there. Outside a transaction they go to the pool and still run side by side.
 */
export async function allForReq<const T extends readonly Task[]>(
  req: Pick<PayloadRequest, 'transactionID'> | undefined,
  tasks: T,
): Promise<Results<T>> {
  if (!req?.transactionID) return (await Promise.all(tasks.map((task) => task()))) as Results<T>
  const results: unknown[] = []
  for (const task of tasks) results.push(await task())
  return results as Results<T>
}
