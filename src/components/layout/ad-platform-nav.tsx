import Link from 'next/link';

export function AdPlatformNav({ current }: { current: 'meta' | 'google' }) {
  return (
    <nav className="crm-section-nav w-fit" aria-label="Plataformas de anúncios">
      {([
        ['meta', '/meta-ads', 'Meta Ads'],
        ['google', '/google-ads', 'Google Ads'],
      ] as const).map(([id, href, label]) => (
        <Link key={id} href={href} className="crm-section-link" aria-current={id === current ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
