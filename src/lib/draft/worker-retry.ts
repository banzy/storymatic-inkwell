/** Retry only transient network failures. Account, validation and editorial errors need attention. */
export function retryDelay(error: string | null | undefined, attempt: number): number | null {
  if (!Number.isInteger(attempt) || attempt < 0 || attempt >= 3) return null;
  if (
    !error ||
    !/couldn't reach its writing assistance|could not complete the request \(network\)/i.test(error)
  )
    return null;
  return 5000 * 2 ** attempt;
}
