const PHONE_QUERY = '(max-width: 39.99rem)';

/** Whether the window is phone-sized (below Tailwind's `sm`), where popovers open as sheets. */
export function isPhone(): boolean {
  return typeof matchMedia === 'function' && matchMedia(PHONE_QUERY).matches;
}
