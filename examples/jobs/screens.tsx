import { useState } from "react";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router";
import type { SessionView } from "../../app/features/auth/session";
import AgendaRoute from "../../app/features/jobs/agenda-route";
import JobRoute, { loader, shouldRevalidate } from "../../app/features/jobs/job-route";
import ProtectedSection from "../../app/features/navigation/protected-route";
import type { NavigationRole } from "../../app/features/navigation/role-navigation";

export function ExampleScreens({ account }: { account: { id: number; displayName: string; role: NavigationRole } }) {
  const [router] = useState(() => {
    const session: SessionView = {
      user: account, idleExpiresAt: "2099-01-01T01:00:00Z", expiresAt: "2099-01-01T08:00:00Z",
    };
    return createMemoryRouter([{
      path: "/", element: <Outlet context={session} />, hydrateFallbackElement: <p role="status">Cargando obras…</p>,
      children: [
        { index: true, element: <Link to="/jobs">Abrir obras</Link> },
        { path: "jobs/:jobId?/:action?", Component: JobRoute, loader, shouldRevalidate },
        { path: "agenda", Component: AgendaRoute },
        { path: "panel/:section", Component: ProtectedSection },
      ],
    }], { initialEntries: ["/jobs"] });
  });
  return <RouterProvider router={router} />;
}
