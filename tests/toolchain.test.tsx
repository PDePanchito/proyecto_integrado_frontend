import { Button } from "@heroui/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

describe("HeroUI test environment", () => {
  it("supports keyboard activation and disabled controls", async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(<><Button onPress={onPress}>Continuar</Button><Button isDisabled>Guardar</Button></>);
    await user.tab();
    expect(screen.getByRole("button", { name: "Continuar" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onPress).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
  });
});
