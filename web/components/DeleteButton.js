'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api-client.js';
import { Button, Alert, AlertDescription, Spinner } from '@seferdesign/ui';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from './ui/alert-dialog.js';

export default function DeleteButton({ endpoint, returnTo, label = 'Delete record', description = 'This action cannot be undone.' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    setDeleting(true);
    setError('');
    try {
      await apiRequest(endpoint, { method: 'DELETE', failure: 'Could not delete record' });
      toast.success(`${label} completed.`);
      setOpen(false);
      router.push(returnTo);
    } catch (cause) {
      setError(cause.message);
      setDeleting(false);
    }
  }

  return (
    <>
      <AlertDialog open={open} onOpenChange={(nextOpen) => { if (!deleting) setOpen(nextOpen); }}>
        <AlertDialogTrigger asChild>
          <Button variant="ghost" className="text-danger hover:text-danger" type="button"><Trash2 className="size-4" aria-hidden="true" />{label}</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{label}?</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <AlertDialogFooter>
            <AlertDialogCancel asChild><Button variant="outline" disabled={deleting}>Cancel</Button></AlertDialogCancel>
            <Button aria-busy={deleting} variant="destructive" disabled={deleting} onClick={remove}>{deleting ? <Spinner /> : <Trash2 className="size-4" aria-hidden="true" />}{deleting ? 'Deleting...' : label}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
