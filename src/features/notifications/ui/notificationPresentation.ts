/** Presentation-only partition. Existing urgency/date order is stable in each state.
 * Notifications have no arrival timestamp; a due date must never pretend to be one.
 */
export function orderNotificationCards<T>(items: readonly T[], isOpened: (item: T) => boolean) {
  const unread: T[] = [];
  const read: T[] = [];
  for (const item of items) (isOpened(item) ? read : unread).push(item);
  return [
    ...unread.map((item, index) => ({ item, isOpened: false, emphasis: Math.min(index + 1, 4) })),
    ...read.map(item => ({ item, isOpened: true, emphasis: 0 })),
  ];
}
