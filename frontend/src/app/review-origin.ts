/** Navigation state on links from Att granska, so the transaction page leads back there. */
export const FROM_REVIEW = { from: 'granska' } as const;

/** Whether a navigation's state says it came from Att granska. */
export function cameFromReview(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as { from?: unknown }).from === FROM_REVIEW.from
  );
}
