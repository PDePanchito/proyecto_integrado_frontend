import { Alert, Button, EmptyState, Spinner } from "@heroui/react";

type Props =
  | { state: "loading"; message: string }
  | { state: "empty"; title: string; message: string }
  | { state: "error"; message: string; onRetry?: () => void };

export function CollectionFeedback(props: Props) {
  if (props.state === "loading") {
    return (
      <div role="status" className="flex items-center gap-3 py-4">
        <Spinner aria-hidden="true" /> {props.message}
      </div>
    );
  }
  if (props.state === "empty") {
    return (
      <EmptyState role="status" className="items-start gap-1 text-left">
        <strong>{props.title}</strong>
        <p>{props.message}</p>
      </EmptyState>
    );
  }
  return (
    <div className="grid justify-items-start gap-3">
      <Alert status="danger" role="alert">
        <Alert.Indicator />
        <Alert.Content><Alert.Description>{props.message}</Alert.Description></Alert.Content>
      </Alert>
      {props.onRetry && (
        <Button variant="secondary" className="min-h-11" onPress={props.onRetry}>Reintentar</Button>
      )}
    </div>
  );
}
