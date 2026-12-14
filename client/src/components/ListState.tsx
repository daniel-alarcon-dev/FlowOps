import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface ListStateProps {
  isLoading: boolean;
  isError: boolean;
  isEmpty?: boolean;
  emptyLabel?: string;
  errorLabel?: string;
  onRetry?: () => void;
  children: ReactNode;
}

/** Shared loading, error, and empty state for pages that render a list. */
export function ListState({
  isLoading,
  isError,
  isEmpty = false,
  emptyLabel = "Nothing here yet.",
  errorLabel = "Could not load this list.",
  onRetry,
  children,
}: ListStateProps) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground" role="status">
        <Spinner />
        Loading...
      </div>
    );
  }

  if (isError) {
    return (
      <div className="space-y-3 py-12 text-center" role="alert">
        <p className="text-sm text-red-400">{errorLabel}</p>
        {onRetry && (
          <Button type="button" variant="outline" className="border-white/10 bg-white/5 text-white hover:bg-white/10" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    );
  }

  if (isEmpty) {
    return <p className="py-12 text-center text-sm text-muted-foreground">{emptyLabel}</p>;
  }

  return <>{children}</>;
}

interface LoadMoreProps {
  hidden: boolean;
  pending: boolean;
  onClick: () => void;
}

export function LoadMore({ hidden, pending, onClick }: LoadMoreProps) {
  if (hidden) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className="mt-6 w-full border-white/10 bg-white/5 text-white hover:bg-white/10"
      disabled={pending}
      onClick={onClick}
    >
      {pending ? "Loading..." : "Load more"}
    </Button>
  );
}
