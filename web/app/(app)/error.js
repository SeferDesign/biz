'use client';

import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';

export default function ErrorPage({ reset }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Something went wrong</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>This page could not be shown. Try again, and if it keeps happening check that the API is running.</p>
        <Button type="button" variant="outline" size="sm" onClick={reset}>Try again</Button>
      </AlertDescription>
    </Alert>
  );
}
