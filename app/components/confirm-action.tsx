import { AlertDialog, Button } from "@heroui/react";
import { useId } from "react";

type Props = {
  trigger: string;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export function ConfirmAction({ trigger, title, description, confirmLabel, onConfirm }: Props) {
  const descriptionId = useId();
  return (
    <AlertDialog>
      <Button variant="secondary" className="min-h-11">{trigger}</Button>
      <AlertDialog.Backdrop isKeyboardDismissDisabled={false} className="max-h-full">
        <AlertDialog.Container placement="center" className="max-h-full p-4">
          <AlertDialog.Dialog aria-describedby={descriptionId} className="max-w-full overflow-y-auto">
            {({ close }) => (
              <>
                <AlertDialog.Header><AlertDialog.Heading>{title}</AlertDialog.Heading></AlertDialog.Header>
                <AlertDialog.Body id={descriptionId} className="shrink-0">{description}</AlertDialog.Body>
                <AlertDialog.Footer className="flex-wrap gap-2">
                  <Button variant="secondary" className="min-h-11 max-w-full whitespace-normal" onPress={close}>Cancelar</Button>
                  <Button className="h-auto min-h-11 max-w-full whitespace-normal" onPress={() => { close(); onConfirm(); }}>
                    {confirmLabel}
                  </Button>
                </AlertDialog.Footer>
              </>
            )}
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
