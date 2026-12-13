import { createContext } from "react";

// Undefined allows standalone layouts to render their menu without a shared header.
export const WorkspaceMenuSlotContext = createContext<HTMLDivElement | null | undefined>(undefined);
