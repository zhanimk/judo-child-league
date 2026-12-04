export function loginDestination(
  role: string,
  tatamiId: string | null,
  next: string | null,
): string {
  if (role === 'COACH') return '/coach';
  if (role === 'OPERATOR' && tatamiId) return '/operator/' + tatamiId;
  if (
    next &&
    next !== '/' &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    !/[\\\u0000-\u0020\u007f]/.test(next)
  )
    return next;
  return '/tournaments';
}
