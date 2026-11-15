# Role navigation

Run `yarn dev`, open the local app and select an example profile. Each profile opens its first section. Each destination supports direct links, reload and browser history. The navigation highlights the current page and moves focus to its heading after navigation.

The development route is `/vista-previa/:role/:section?`. Its loader checks both the profile and the section. Production builds expose the public landing page. The profile chooser and preview route are development tools and do not create a session or access business records.

## Adding a screen

1. Put the screen beside its feature and register its real route in `app/routes.ts`.
2. Use the role menu in `app/features/navigation/role-navigation.ts` for labels, order and section IDs. Keep the screen's URL and the navigation target in agreement.
3. Mount `WorkspaceNavigation` with the role from the validated session once the backend session contract is available. Enforce permissions and record ownership on the API.
4. Exercise the allowed route, a direct visit outside the role's scope, keyboard focus, narrow layouts and both themes.
