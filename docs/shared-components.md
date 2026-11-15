# Shared frontend components

Run `yarn preview:components` and open the local URL printed by Vite. The example uses synthetic jobs and in-memory state. The production build has no route for it.

- Compose `LabeledField` inside a HeroUI `Form`. Pass the Spanish label, value, change handler and validation error. Keep the draft value when validation fails.
- Pass stable row and column IDs to `RecordTable`. The first column identifies each row. Supply a Spanish accessible name and wrap the table in a container that can shrink on mobile.
- Use `CollectionFeedback` for loading, empty results or a safe Spanish error. Supply a retry handler when repeating the read is safe. Preserve the active filter during retry.
- Use `ConfirmAction` for a decision that needs confirmation. Describe the consequence, give the confirm button a specific verb, and perform the action in `onConfirm`. For a server mutation, the caller owns the pending, success and failure states.

Apply `.omega-theme` to the document element for the field palette, including dialogs. Place route entry points in `app/routes/`, keep feature-specific behavior beside the feature in `app/features/`, and import shared controls from `app/components/`. Keep synthetic examples in `examples/`. Test observable behavior with Testing Library and check the real screen at mobile and desktop sizes.

The light theme uses the FYAG site’s navy header (`#001C38`), quote button (`#001765`), active navigation (`#1F32A7`) and project-card gray (`#F4F4F4`). The dark theme adds lighter accents for contrast. The theme menu follows the device by default and remembers an explicit choice. [Company palette reference](https://frioyagroindustria.cl/)
