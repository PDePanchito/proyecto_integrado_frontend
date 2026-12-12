# Omega FYAG frontend

Omega is the web and mobile frontend for Frío y Agroindustria. It uses React Router and HeroUI.

## Technologies Used

- [React Router v8](https://reactrouter.com/)
- [HeroUI v3](https://heroui.com/)
- [Tailwind CSS v4](https://tailwindcss.com/)
- [Tailwind Variants](https://tailwind-variants.org)
- [TypeScript](https://www.typescriptlang.org/)
- [React 19](https://react.dev/)

## How to Use

To clone the project, run the following command:

```bash
git clone https://github.com/PDePanchito/proyecto_integrado_frontend.git
cd proyecto_integrado_frontend
```

### Runtime

Use the Node.js LTS release pinned in `.nvmrc` and Yarn Classic 1.22.22. Run `nvm install` and `nvm use` from this directory. If Yarn is missing after switching Node versions, run `npm install --global yarn@1.22.22`.

### Install dependencies

```bash
yarn install --frozen-lockfile
```

### Run the development server

```bash
yarn dev
```

### Run the local jobs mock preview

Run `yarn preview:jobs` and open the URL Vite prints. The launcher enables the mock for this process only and works on Windows, macOS, and Linux. Use `yarn preview:jobs --port 5174 --strictPort` to pick a port without falling back to another one. The default host is `127.0.0.1`, and `--host` accepts only `127.0.0.1`, `localhost`, or `::1`.

### Build for production

```bash
yarn build
yarn start
```

Production hosting uses Cloudflare Workers. See [deployment and API proxy](docs/cloudflare-deployment.md) for configuration, validation and publishing.

See the [MVP delivery guide](docs/mvp-delivery-guide.md) for published links, private access arrangements, demonstration steps and pending acceptance gates. For a concise role summary, automatic service-sheet approval diagram and real-device V3 findings, see the [system guide](docs/system-guide.md).

See the [mobile installation guide](docs/mobile-installation.md) for home-screen installation and connection-loss testing. For new screens, see [role navigation](docs/role-navigation.md) and [shared components](docs/shared-components.md). The [audit history](docs/audit-history.md) guide covers the Gerencia history screen.

### Type checking

```bash
yarn typecheck
```

### Linting

```bash
yarn lint
```

### Tests

```bash
yarn test
```
