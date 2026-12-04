export function CoachIcon({
  name,
}: {
  name:
    | 'home'
    | 'trophy'
    | 'file'
    | 'profile'
    | 'lock'
    | 'arrow'
    | 'refresh'
    | 'logout'
    | 'check'
    | 'plus';
}) {
  const paths = {
    home: 'm3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
    trophy:
      'M8 3h8v6a4 4 0 0 1-8 0V3Zm0 2H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4m-4 1v5m-4 3h8m-10-3h12',
    file: 'M14 3H5v18h14V8Zm0 0v5h5M8 12h8m-8 4h6',
    profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2',
    lock: 'M6 10h12v11H6Zm3 0V6a3 3 0 0 1 6 0v4m-3 5v2',
    arrow: 'M5 12h14m-5-5 5 5-5 5',
    refresh: 'M20 7v5h-5M4 17v-5h5m10-5a8 8 0 0 0-13-1m-1 11a8 8 0 0 0 13 1',
    logout: 'M9 3H4v18h5m4-14 5 5-5 5m-6-5h14',
    check: 'm5 12 4 4L19 6',
    plus: 'M12 5v14M5 12h14',
  };
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
