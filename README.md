## Yearn V3 Vault Indexer (and Timelocks too)

This repository contains an Envio indexer for Yearn V3 vaults and a fee calculator script to analyze depositor positions. Timelock contracts have also been added to reduce dependency on Tenderly alert monitoring (and reduce Tenderly RPC consumption/costs).

Ethereum shared debt allocator policy events are documented in the
[allocation event contract](docs/allocation-history/README.md). Envio provides normalized event
evidence; Kong owns archive-RPC enrichment, allocation processing, and materialized-run
certification.

*Please refer to the [documentation website](https://docs.envio.dev) for a thorough guide on all [Envio](https://envio.dev) indexer features*

### Debugging

1. Start docker desktop
2. Run `ps auxf | grep docker-proxy` and then `sudo kill 1234` to manually kill the processes with docker-proxy
3. Stop and remove the current docker containers
```
docker stop generated-graphql-engine-1 generated-envio-postgres-1
docker rm generated-graphql-engine-1 generated-envio-postgres-1
```
4. Now run envio with `pnpm dev`

### Pre-requisites

- [Node.js (use v18 or newer)](https://nodejs.org/en/download/current)
- [pnpm (use v8 or newer)](https://pnpm.io/installation)
- [Docker desktop](https://www.docker.com/products/docker-desktop/)

### Setup

```bash
# Install dependencies
pnpm install
```

### Run the Indexer

```bash
pnpm dev
```

Visit http://localhost:8080 to see the GraphQL Playground, local password is `testing`.

### Tokenized strategy lifecycle

`YearnV3Strategy.NewTokenizedStrategy(address,address,string)` is indexed with a
wildcard subscription on each configured chain. Initialization runs through
delegatecall and emits from the new strategy address, so discovery must work
before that address appears in a vault's `StrategyChanged` event.

The emitter must match the event's `strategy` parameter. Matching events register
the strategy address for every configured `YearnV3Strategy` event, including
reports, shutdowns, and management or emergency-admin changes. Those events remain
restricted to discovered addresses. Existing vault and splitter discovery paths
still apply.

`V3TokenizedStrategyDeployed` records the emitter as `strategyAddress`, the event's
`strategy`, `asset`, and `apiVersion`, and full block/transaction/log provenance.
Its nullable `transactionTo` is the top-level deployment transaction destination;
it is useful factory provenance but is not itself proof that the destination is a
canonical Yearn factory. The initialization event supplies no factory parameter,
and direct contract creation has no transaction destination.

The initialization event also supplies no management address. Consumers that need
initial-management attribution must read `management()` from archive state at the
deployment block. Later management and emergency-admin changes are not indexed;
read them from archive state too. `V3StrategyShutdown` records the strategy
emitter and the same standard provenance fields. None of these events is an endorsement or verification of a
strategy's implementation.

Run the lifecycle routing regression tests with
`corepack pnpm exec vitest run test/tokenized-strategy.test.ts`.
Deploying this schema/config change requires the normal database reset and
backfill; verify deployment, report, management, and shutdown coverage at a fixed
block.

### Environment Variables

Copy `.env.example` to `.env` and fill in values as needed:

- `ENVIO_GRAPHQL_URL`, `ENVIO_PASSWORD`
- `ENVIO_PG_SSL_MODE=false` for local Docker or Render internal Postgres
- `HASURA_GRAPHQL_ROLE=admin`
- `ENVIO_THROTTLE_CHAIN_METADATA_INTERVAL_MILLIS=500`
- `ENVIO_THROTTLE_PRUNE_STALE_DATA_INTERVAL_MILLIS=30000`
- `ENVIO_THROTTLE_LIVE_METRICS_BENCHMARK_INTERVAL_MILLIS=1000`
- `ENVIO_THROTTLE_JSON_FILE_BENCHMARK_INTERVAL_MILLIS=500`
- `RPC_URL` (global override), or chain-specific `RPC_URL_ETHEREUM`, `RPC_URL_BASE`, `RPC_URL_ARBITRUM`, `RPC_URL_POLYGON`

### InfiniFi escrow discovery

InfiniFi needs no RPC endpoint. `FarmsAdded`/`FarmsRemoved` index their farm list, so the log carries only its hash. The handlers recover the list from data Envio already indexes:

- The transaction input (`fields: { transaction: ["input"] }`). Any call that passes the list on keeps its 32-byte words together: direct `addFarms`/`removeFarms`, a timelock `executeBatch`, a Safe or MultiSend, or `MaturedFarmCleaner.removeMaturedFarm`. A run whose keccak256 equals the topic is the list.
- If the list was built on-chain, the timelock `CallScheduled` row (`TimelockEvent`) that queued the call.

Each maturity escrow is `new RWAEscrow(...)` in its farm's constructor, so its address is the farm's CREATE address at nonce 1. Escrows are registered as `InfinifiEscrow` dynamic contracts. Maturity farms without an escrow have nothing at that address, so the registration stays empty. If an added list cannot be recovered, the indexer stops with an error. If a removed list cannot be recovered, it logs an error and keeps watching those escrows.

### Render

`render.yaml` now sets the Envio runtime vars that recent Envio versions require in production mode. The indexer also derives `HASURA_GRAPHQL_ENDPOINT` from `HASURA_SERVICE_HOST` and `HASURA_SERVICE_PORT`, so you should not need a manual post-deploy override in Render anymore. The only secrets you still need to provide in the Render dashboard are:

The indexer start script derives `ENVIO_PG_*` from Render's `ENVIO_DATABASE_URL`, runs `envio local db-migrate up`, then runs `envio start` in the same environment. This keeps Envio's entity and history tables in sync with `schema.graphql` before rollback/reorg handling can touch them.

The start script has no automatic database-reset path. Persisted-config
incompatibilities, missing-chain rows, watchdog restarts, database failures,
and all other startup errors fail closed and preserve PostgreSQL for
investigation.

The indexer is pinned to Envio 3.3, which includes upstream multichain and
factory-indexer scheduler/stability improvements.

On Render, the same start script monitors `chain_metadata` while Envio runs.
It gets an independent `eth_blockNumber` head through the corresponding
`ENVIO_RPC_URL_<CHAIN>` variable, so `chain_metadata.block_height` is never
mistaken for a live chain head. If a chain is materially behind that head and
its processed block, fetched block, and event count all remain unchanged, the
watchdog emits structured diagnostics with the chain, head, source, lag, and
reason. Render defaults to `ENVIO_STALL_WATCHDOG_MODE=observe`; set the mode to
`restart` only after reviewing those diagnostics. Restart mode terminates only
the indexer child process group, so Render resumes from the existing database
checkpoint without resetting or modifying it. `off` disables the watchdog.

The interval, timeout, minimum lag, startup grace, cooldown, required
consecutive observations, restart budget, RPC timeout, and RPC concurrency are
configured by `ENVIO_STALL_WATCHDOG_INTERVAL_MILLIS`,
`ENVIO_STALL_WATCHDOG_TIMEOUT_MILLIS`,
`ENVIO_STALL_WATCHDOG_MIN_BLOCK_LAG`,
`ENVIO_STALL_WATCHDOG_STARTUP_GRACE_MILLIS`,
`ENVIO_STALL_WATCHDOG_COOLDOWN_MILLIS`,
`ENVIO_STALL_WATCHDOG_CONSECUTIVE_OBSERVATIONS`,
`ENVIO_STALL_WATCHDOG_RESTART_BUDGET`,
`ENVIO_STALL_WATCHDOG_RPC_TIMEOUT_MILLIS`, and
`ENVIO_STALL_WATCHDOG_RPC_CONCURRENCY`.

- `ENVIO_API_TOKEN`
- `HASURA_GRAPHQL_ADMIN_SECRET`
- `HASURA_GRAPHQL_JWT_SECRET`

For `HASURA_GRAPHQL_JWT_SECRET`, use a JSON value that pins all JWT-authenticated traffic to the `readonly` Hasura role:

```json
{"type":"HS256","key":"<random-secret>","claims_namespace":"https://hasura.io/jwt/claims","claims_format":"json","claims_map":{"x-hasura-default-role":{"value":"readonly"},"x-hasura-allowed-roles":{"value":["readonly"]}}}
```

Generate the `key` value with:

```bash
openssl rand -base64 32
```

Keep this value in Render as a secret env var and do not commit it to the repository.

### Generate Hasura JWTs

This repo includes a helper that reads `HASURA_GRAPHQL_JWT_SECRET` and generates a signed JWT. It always emits Hasura claims with the `readonly` role.

```bash
HASURA_GRAPHQL_JWT_SECRET='{"type":"HS256","key":"<random-secret>","claims_namespace":"https://hasura.io/jwt/claims","claims_format":"json","claims_map":{"x-hasura-default-role":{"value":"readonly"},"x-hasura-allowed-roles":{"value":["readonly"]}}}' \
pnpm jwt:generate --sub user-123 --ttl 3600 --user-id user-123
```

### Calculate Depositor Fees

Once the indexer is running, use the Python calculator to analyze any depositor:

```bash
python3 scripts/calc_depositor_fees.py <depositor-address>
```

**Example:**
```bash
python3 scripts/calc_depositor_fees.py 0x93A62dA5a14C80f265DAbC077fCEE437B1a0Efde
```

The script now validates that the performance fee stays constant across the depositor's entire history and that the management fee remains zero. It samples five even-spaced blocks between the first and last event, checks the fee configuration via the accountant contract, and stops with a clear error if anything changed so you can trust the rest of the calculation.

**Output includes:**
- Complete list of deposits, withdrawals, and transfers
- Current position (shares and value)
- Total profit/loss to date
- Estimated fees paid
- Complete event timeline
- Debugging information for fee calculation verification

**Environment Variables:**
- `ENVIO_GRAPHQL_URL` - GraphQL endpoint (default: `http://localhost:8080/v1/graphql`)
- `ENVIO_PASSWORD` - GraphQL password (default: `testing`)
- `RPC_URL` - Ethereum RPC endpoint for current state queries (default: `https://eth.merkle.io`)

### Generate files from `config.yaml` or `schema.graphql`

```bash
pnpm codegen
```

### Watched contract coverage

`WatchedContract` has one row per dynamically registered Yearn contract:
`chainId`, `address` (EIP-55), `contractName` and `registrationBlock`. The
indexer watches an address from the event that registered it and never
backfills, so events the address emitted at or before `registrationBlock` may
be missing. Consumers such as Kong read those from RPC and use this indexer
after that block. Addresses listed in `config.yaml`, Morpho vaults and InfiniFi
escrows have no row.

When adding a `context.chain.<Contract>.add(address)` registration, call
`watch(context, event, "<Contract>", address)` in the matching `onEvent`
handler under the same condition.

### Curation discovery coverage

Morpho V1/V2 factory creation events are indexed as `CurationFactoryEvent`.
Factory-created vaults are dynamically registered even when their initial owner
is outside Yearn: later owner/curator changes must remain discoverable. Policy
and TVL attribution stay in the metrics consumer. Existing governance monitoring
remains in `MorphoGovernanceEvent`; V1 also records `SetCurator` and
`OwnershipTransferred`. V2 already records adapter additions/removals and role
changes. Discovery does not exclude small or unnamed known vaults.

`src/morpho/curation-scope.json` defines the static bootstrap, factory ranges and
scope hash. Its identical consumer copy lives in yearn-metrics at
`src/yearn_data/inventories/envio-curation-scope.json`. `docs/morpho-coverage.json`
remains the maintained governance inventory. Keep all three consistent when
changing the bootstrap. The scope hash is SHA-256 of compact JSON excluding
`scopeHash`, preserving key order. Review the scope entries against config when changing either file.

`CurationIndexingState` advances every 1,000 blocks, starting at the configured
curation floor and accepting only contiguous checkpoints. Installing code at a
later height cannot attest earlier history. Metrics requires the matching scope,
processed range and a canonical indexed anchor before trusting even an empty
result; otherwise it falls back to RPC.

Full factory discovery starts at HyperEVM block 1,988,677 and Robinhood block
288. Existing unrelated contracts retain their earlier configured start floors.
Deploy with a reviewed historical backfill, preferably a separate indexer so the
current endpoint remains available. Do not reset a serving database implicitly.
Verify `CurationIndexingState` and positive creation/adapter events on every
curation chain before switching the consumer endpoint. A successful codegen or
schema migration alone does not prove backfill coverage.

Validation:

```sh
corepack pnpm codegen
corepack pnpm exec tsc --noEmit
corepack pnpm exec vitest run
```
