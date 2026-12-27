import Link from 'next/link';
import { Pencil } from 'lucide-react';
import DeleteButton from './DeleteButton.js';
import { Button } from '@seferdesign/ui';

export default function ResourceActions({ editHref, deleteEndpoint, returnTo, label }) {
  return (
    <div role="group" className="flex flex-wrap items-center gap-1" aria-label={`${label} actions`}>
      <Button asChild variant="ghost"><Link href={editHref}><Pencil className="size-4" aria-hidden="true" />Edit</Link></Button>
      <DeleteButton endpoint={deleteEndpoint} returnTo={returnTo} label={`Delete`} />
    </div>
  );
}
