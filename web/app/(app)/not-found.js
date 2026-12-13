import Link from 'next/link';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty.js';

export default function NotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Page not found</EmptyTitle>
        <EmptyDescription>That record or page does not exist. <Link className="inline-link" href="/">Back to the overview</Link></EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
