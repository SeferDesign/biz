import { Skeleton } from '../../components/ui/skeleton.js';

// Shown the moment a link is clicked, while the next page waits on the API.
export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading">
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="space-y-2">
        {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-11 w-full" />)}
      </div>
      <span className="sr-only">Loading...</span>
    </div>
  );
}
