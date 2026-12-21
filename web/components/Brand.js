import Link from 'next/link';
import { companyInfo } from '@seferbiz/company';
import { cn } from '@/lib/utils';
import BizIcon from './BizIcon.js';

/** The Sefer Design Co. logo with the small Biz app icon right after it. */
export function BrandLockup({ size = 'md' }) {
  const large = size === 'lg';
  return (
    <>
      {companyInfo.logo?.pathPublic ? (
        <img
          src={companyInfo.logo.pathPublic}
          alt={companyInfo.name}
          className={cn('h-auto max-w-none shrink-0 brightness-0 dark:invert', large ? 'w-[170px]' : 'w-[130px]')}
        />
      ) : null}
      <BizIcon className={large ? 'size-6' : 'size-5'} />
    </>
  );
}

/** The mark on the sign-in, password and consent pages. */
export default function Brand({ href = companyInfo.website, label = companyInfo.name, classes = 'inline-flex items-center gap-2.5', size = 'lg' }) {
  return (
    <Link className={classes} href={href} aria-label={`Biz, ${label}`}>
      <BrandLockup size={size} />
    </Link>
  );
}
