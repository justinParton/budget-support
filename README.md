# BudgetOS

BudgetOS is a self-hosted transaction organizer for households that share a credit card account. It tracks each cardmember’s purchases, credits, and assigned payments, and calculates how much they still owe.

## Start with Docker

Start BudgetOS from this directory.

```sh
docker compose up --build
```

Open [localhost:3000](http://localhost:3000). On another device on your private network, use the Docker host’s address on port 3000. Anyone who can reach that port can use BudgetOS, so use the supplied configuration on a trusted private network.

SQLite is stored in `./data/budget.db` on the host and survives container recreation. For a file-based backup, stop BudgetOS and copy the data directory before restarting it.

## Publish the container image

`scripts/publish-images.sh` builds the root Dockerfile's `runtime` stage and
publishes one image at `REGISTRY/app:<tag>`. It reads the version from the root
`package.json`. GitLab CI supplies the registry path and login credentials
through `CI_REGISTRY_IMAGE`, `CI_REGISTRY_USER`, and `CI_REGISTRY_PASSWORD`.

For local publishing, use Docker, Git, and Node.js, authenticate with the
registry, and set the registry project path explicitly:

```sh
REGISTRY=registry.gitlab.com/group/project DRY_RUN=1 bash scripts/publish-images.sh
REGISTRY=registry.gitlab.com/group/project bash scripts/publish-images.sh
```

Commit changes before publishing. Add `ALLOW_DIRTY=1` for a preview of
uncommitted changes. Local login can also use `GITLAB_USERNAME` and
`GITLAB_TOKEN`. Override `IMAGE_TAG` or `PLATFORMS` when needed.

The script publishes a commit tag and a matching version tag when a clean
commit carries `v` plus the package version. `PUBLISH_LATEST=auto` publishes
`latest` only from the default branch, excluding CI tag pipelines. Use `0` to
suppress `latest` or `1` to force it. Every published tag is verified.

The supplied Compose file builds from source. For registry deployment, use the
published `/app` image for the `budgetos` service and preserve its `/app/data`
volume, port, and initialization settings.

## Import statements and allocate payments

1. Open **Cardmembers** and add the people who use the account. Enter an optional statement identifier such as `J DOE` or `1234` to match their purchase and credit rows automatically.
2. Choose **Import CSV** and pick or drop a UTF-8, comma-separated statement with a header row. BudgetOS accepts files up to 10 MB with up to 50,000 data rows.
3. Enter a source account label and use that same label for subsequent exports of that account. Verify the date, description, and amount mappings. Map the cardmember column for auto-assignment and a stable transaction reference when the export provides one.
4. Choose the amount layout. For one signed amount column, select the sign used for purchases. For two amount columns, map charges and credits separately. Select the date order for local dates. Dates use four-digit years, and ISO dates such as `2026-01-31` are accepted in every mode. Amounts are USD.
5. Under **Identify payments**, pick the column containing the transaction type or description and add the exact values the statement uses for payments. For example, add `PAYMENT` from a type column or `Online payment` from a description column. Case and repeated spaces are normalized. Review the classifications before importing.
6. Save the import. BudgetOS reports the imported rows, skipped duplicates, and rejected lines with reasons. Use **Needs assignment** to review unmatched entries and choose **Paid for** on each payment. Use the Type dropdown to correct payments or credits.

Payments and other credits are expected on the credit side of the selected amount layout. BudgetOS uses a source-account-scoped transaction reference when available and otherwise compares date, description, and amount. Map the reference when an export can contain identical-looking entries.

### Reading the balance

A cardmember’s opening balance is the net of their assigned activity before the selected period. Purchases increase their balance, while refunds, other credits, and assigned payments reduce it. For example, a $200 opening balance, $100 in purchases, a $20 refund, and a $150 payment leave $130 due. An overpayment carries forward as a credit.

Balances start at zero before the first imported statement. Import the relevant earlier activity to account for opening balances. Use **Needs assignment** to find unresolved transactions through the selected end date. Only assigned transactions affect individual balances.

## Add a plugin

Create a directory such as `apps/example/`. The folder name and manifest ID must be the same lowercase slug.

| File | Contract |
| --- | --- |
| `manifest.json` | Provide `id`, `name`, `description`, a Lucide icon name such as `WalletCards`, and an optional numeric `order`. |
| `index.jsx` | Default export a React component for `/apps/<id>`. Vite loads its code when the user opens that route. |
| `schema.sql` | Optional SQLite setup executed on startup. Use idempotent SQL and choose table names that avoid conflicts with other plugins. |
| `api.js` | Optionally export a synchronous `createRouter(db)` that returns an Express router. BudgetOS mounts it at `/api/<id>`. |

Run `docker compose up --build` to package the new frontend and register the backend on startup. Plugins execute as trusted application code and share the database.

## Local development

Use Node.js 22.12 or newer. Install dependencies with `npm ci`, then run `npm run dev:server` and `npm run dev` in separate terminals. Vite proxies the API to port 3000. Use `BUDGET_DB_PATH` to select a separate SQLite file for development. Run `npm run build` for the production frontend and `npm test` for the integration checks.
