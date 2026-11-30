import './tournament-logo.css';
export function TournamentLogo({
  name,
  src,
  large = false,
}: {
  name: string;
  src?: string;
  large?: boolean;
}) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toLocaleUpperCase();
  return (
    <span className={`tournament-logo${large ? ' tournament-logo-large' : ''}`}>
      {src?.startsWith('data:image/') /* eslint-disable-next-line @next/next/no-img-element */ ? (
        <img src={src} alt={name} />
      ) : (
        <span aria-hidden="true">{initials || 'J'}</span>
      )}
    </span>
  );
}
