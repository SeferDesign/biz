import { cn } from '@/lib/utils';

// The Biz app icon, light and dark (SeferDesign/brand). Each is already a rounded square, so no radius of our own.
export default function BizIcon({ className = 'size-6' }) {
  return (
    <>
      <img src="/images/biz-light.svg" alt="" aria-hidden="true" className={cn('shrink-0 dark:hidden', className)} />
      <img src="/images/biz-dark.svg" alt="" aria-hidden="true" className={cn('hidden shrink-0 dark:block', className)} />
    </>
  );
}
