# WaveSight AI Current Entry

This file is the default routing entry. It is a router, not a full wiki.

Cross-module rules, design, execution and delivery mappings: [Guanlan Harness](agent-workflow/harness/README.md). Read the matching module only; the registry is an index, not an additional source of business rules.

Shared rules listed in `agent-workflow/harness/shared-sources.json` are generated runtime copies. Their only editable sources are in the private workspace manager `Harness/` directory. Read the local copies when using rules; for rule changes edit the canonical source and synchronize with `Harness/03-执行/shared.py`. Do not edit generated copies independently. Project-specific contracts and executable brand assets remain owned here.

Do not scan all Markdown at task start. Read only this file, the required `context/` files, and directly relevant task files.

## Current Version

- Current release: WaveSight `V4.8.1-research-retirement`; the compatibility shell is `SITE-V4.6.1-research-retirement`.
- Current Data Center Git baseline: `GUANLAN-DATA-CENTER-V4.8.1-internal-foundation`, tagged independently as `data-center-v4.8.1-internal-foundation`.
- Funding Insights remains independently versioned as `FUNDING-INSIGHT-V1.5.0-china-market`; Data Center tags must not be reused for the application website.
- Current local knowledge base: the physically independent Guanlan AI Vault (`GUANLAN-VAULT-V1.2-private-evidence-linked`). It is the local operations and human-readable knowledge front door; the repository-local `vault/` path is retired.
- Current financing monitor: `FINANCING-MONITOR-1`, independently implemented under `agent-workflow/financing/`. Cloud daily execution at 08:10 Asia/Shanghai uses GitHub Actions for discovery/production and the VPS Hermes supervisor for review, CI recovery, merge and publication; `funding-health-dispatch.yml` retains the 08:10 idempotent trigger and 10:30 fallback. The existing local Codex automation `automation` checks cloud execution, recovers authorized failures/publication and tidies owned workspaces daily at 10:30 Asia/Shanghai; the old `ai` task has been removed. This check does not add another discovery or intraday verification schedule. These own all AI financing sectors and six consumer AI hardware categories. No other daily verification follow-ups are scheduled. Embodied intelligence, robotics bodies/components, standalone FDE/hardware content, Community and Builders monitoring are paused/excluded. Old daily Windows tasks and legacy daily workflow definitions are deleted; Community and Builders task definitions/code are retained and disabled. Current execution and recovery rules: `docs/unified-daily-monitoring.md`; the old comprehensive monitor/controller and its score, volume and time-window rules are not dependencies.
- Current evidence archive: `PRIVATE-EVIDENCE-STORE-V2.0` is the authoritative content-addressed original-body store outside the public repository and Vault. The public repository and Vault store locators and links, never complete original bodies.
- Current public product: the independent AI financing site at `https://www.zkdlj.vip/` owns Funding Insights and weekly/monthly reports. Data Center, Trend Radar, Opportunity Map, and operations remain internal supporting surfaces.
- Current dashboard source: `01-SiteV2/site/operations-console.html`, `OPS-V3.13.0-traffic-attribution`; deploy only to the authenticated VPS route `https://www.zkdlj.vip/ops/`, never in the GitHub Pages artifact. The allowlisted administrator email challenge establishes an HttpOnly, SameSite=Strict VPS session for the whole console. Membership & Entitlements keeps aggregate overview separate from persistent Community Application Review, Community Member Management, Mini Program Member Management, PC Account Management and Activity Scheduling subpanels; all reuse the console session and load protected data only when opened. Successful Mini Program member adjustments return to the user list instead of leaving the editor open. Issue/task UI panels are retired; records remain. System Settings owns integration/freshness information and device-local preferences.
- Current Business Signals column version: BSIG-V2.2.0-pipeline-stage-ownership.
- Current First-Line Viewpoints column version: FLV-V1.1.0-history-backfill.
- Current Community Intelligence column version: CINT-V1.4.2-vi-alignment.
- Current Enterprise AI / FDE data version: FDE-V2.0.
- Current Enterprise AI / FDE observation version: FDE-OBSERVATION-V1.0.
- Current AI Hardware data version: HARDWARE-V1.0.
- Current AI Hardware fact/snapshot versions: HARDWARE-FACT-V1.0 / HARDWARE-SNAPSHOT-V1.0.
- Current report-publication version: REPORTS-V1.3.0-funding-portal.
- Current Opportunity Map column version: OMAP-V2.0.0-v4-evidence.
- Current Trend Radar column version: TRADAR-V1.1.0-tag-v4-1.
- Current Raw contract: RAW-V4.0. Full original bodies live only in the configured private evidence repository; public bundles retain `evidence://<content_hash>` locators and body-free metadata.
- Current structured source-intake contract: SOURCE-INTAKE-V1.1.
- Current canonical event contract: EVENT-V1.1.
- Current entity history contract: ENTITY-V1.0.
- Current person review contract: PERSON-REVIEW-V1.1.
- Current factual relationship contract: RELATION-V2.1.
- Current targeted historical collection contract: BACKFILL-V1.0.
- Current financing taxonomy: `AI-FUNDING-TAGS-1.0`, owned by `agent-workflow/financing/taxonomy.json`; see `docs/financing-taxonomy.md`. `TAG-V4.1` remains a factual archive compatibility schema and must not supply current financing filters or classification decisions.
- Current Skill Store version: `v2.4.0`; all 24 active governed Skills follow `GPT-6-ASTRA-SKILL-V1.0`, include `agents/openai.yaml`, and have five-case trigger-eval inventory coverage. Separately registered content, AIP project, and plugin-cache entries are inventory, not additional certified or globally enabled Skills.
- Current data-center rule source: `context/12-data-center-v4.md`.
- `context/07-v3-intelligence-generation-rules.md` documents frozen V3 history only; it is not a production route.
- V2 website pages and old four-column output rules are retired.

## Codex execution contract

- Project default: GPT-6 Astra with high reasoning; quality review uses the same model, experience review uses medium, and bounded evidence exploration retains GPT-5.6 Terra medium.
- Complete authorized local changes with proportional validation; resolve routine gaps from current context and ask only for material missing information. A planning or audit-only request remains read-only.
- For simultaneous module work in different windows, use [independent window submissions](docs/independent-window-submission.md). Keep each window's changes, commit and PR within its declared module scope; integrate shared outputs through their existing gates.
- Resolve current versions from context rather than copying version pins into role prompts. Preserve accepted upstream artifacts and resume only the failed stage and its dependents.
- Use scripts for deterministic computation and gates; keep evidence interpretation and final acceptance with the responsible agent. Static inventory coverage is not a successful model evaluation.
- Skill migration ownership: `agent-workflow/skills/guanlan-skill-editor/references/gpt-6-astra-prompt-contract.md`. Production translation/report provider and V4 data contracts retain independent versions.

## Current Product Goal

SITE-V4.0 is an AI industry data center and structured factual data foundation for AIP products, industry research, and startup decision-support applications.

The shared factual platform preserves source artifacts, exact-span Claims, Entities, CanonicalEvents, evidence-backed classifications and queryable exports. Current automated acquisition is financing-only; other platform capabilities below describe data contracts, not active monitoring instructions.

- product / service;
- funding;
- case / vertical deployment.

The core does not make decisions, judge value or opportunity, recommend actions, or educate readers. Trend, opportunity, funding-insight, and report objects are downstream application outputs and cannot enter V4 canonical tables.

First-line viewpoints are a separate builders column. They are useful for reading public operator / builder viewpoints, but they are not business-signal facts.

## Current Product Surfaces

| Entry | File | Role |
|---|---|---|
| AI Financing Site / 融资情报站 | `https://www.zkdlj.vip/` | independent public application owning financing cards and weekly/monthly reports |
| Data Center / 数据中心 | `01-SiteV2/site/data-center.html` | internal factual-data serving and review surface |
| Application Center / 应用中心 | `trend-radar.html` | internal downstream factual-change surface; Guanlan Research is retired |
| Report compatibility routes | `intelligence-map.html`, `reports.html`, weekly/monthly HTML routes | redirects only to the AI financing site |
| Dashboard / 仪表盘 | `01-SiteV2/site/operations-console.html` | VPS-only authenticated operations backend |

The public website must not expose Data Center or Application Center as primary columns. Funding Insights owns its public navigation and may consume their governed data projections without exposing the internal information architecture.

## Retired Routes

`v3-data-observation.html`, `follow-builders.html`, `community-intelligence.html`, `intelligence-map.html`, `funding-insights.html`, `reports.html`, weekly/monthly HTML routes, and `pipeline-dashboard.html` are compatibility redirects only and must not regain duplicate page content.

Follow-builders / builders viewpoints monitoring is paused, including the independent First-Line Viewpoints schedule. Existing accepted archives remain readable. They must not be used as business-signal facts, relationship-graph evidence, or trend-candidate evidence.

If an old page rule conflicts with `SITE-V4.6.1-research-retirement`, delete or rebuild it instead of restoring the retired research frontstage.

## Current Context

| Document | Use |
|---|---|
| `context/project-memory.md` | stable project memory and non-negotiable long-term rules |
| `context/00-current-state.md` | current project state |
| `context/version-ledger.md` | version baseline and freeze points |
| `context/frontstage-page-contracts.md` | frontstage page contracts |
| `context/01-product-map.md` | SITE-V4.4 product structure and data flow |
| `context/02-vi-style.md` | VI, typography, visual rules |
| `context/04-qc-rules.md` | general quality gates |
| `context/05-daily-monitoring.md` | retired V3 monitoring archive notice |
| `context/06-execution-harness.md` | high-risk execution harness |
| `context/07-v3-intelligence-generation-rules.md` | retired V3 archive notice |
| `context/08-automation.md` | SITE-V4.4 GitHub / site / Guanlan Vault sync automation loop |
| `context/09-current-action-index.md` | current V4 action registry |
| `context/10-experience-automation.md` | action logging and retrospective automation |
| `context/11-hermes-daily-supervision-instructions.md` | Hermes control-plane liveness watchdog |
| `context/12-data-center-v4.md` | SITE-V4.0 factual data contract, boundaries, and daily execution |
| `context/context-index.md` | context router |

For Guanlan copy involving professional domains, read `agent-workflow/governance/professional-copy-guidelines.md`. Typography, copy and design sources are centrally indexed in `agent-workflow/harness/expression-design.md`.

## Current Task Routes

### Institution / Person Profile Collection

Read `agent-workflow/product/public-entity-profiles-v1-contract.md` and `agent-workflow/product/profile-collection-workflow.md`. Use `npm run profiles:queue` with a shared private state directory: claim before researching, retain original captures and individual candidate results, record blockers, and integrate reviewed batches of 30–50. Only the integrator writes profile facts and projections. Keep accepted evidence when a build or publication fails; report accepted, integrated and published counts separately. Use a clean isolated release checkout and fixed Git commit for publication. This route does not authorize starting extra agents, paid model calls or scheduled tasks.

### Operations Backend

Read `docs/operations-console.md` and the affected client/service contract. Astra maintenance uses the project execution contract; the browser console has no direct model inference endpoint. Keep membership decisions, Token allocation arithmetic, sponsor model labels and audit ledgers under their existing service contracts. Async results must still belong to the current session and selected list/editor after every await. Logout invalidates requests and clears protected content. Release requires the OPS regressions, version gate, exact committed VPS assets and authentication checks; a Skill catalog refresh alone is not an operations-backend upgrade.

### Data Center V4

Read:

1. `context/12-data-center-v4.md`
2. `agent-workflow/product/data-center-v4-contract.md`
3. `agent-workflow/product/data-center-v4.schema.json`
4. relevant generator, projection, gate, or data bundle

Rules:

- Every Claim quotes an exact RawDocument span.
- Every formal event resolves to Claim and SourceArtifact references.
- FDE, hardware, and tags are projections/assertions from accepted evidence only.
- Missing and conflicting fields remain explicit.
- Importance, value, opportunity, trend maturity, recommendation, advice, `why_watch`, and `business_meaning` are forbidden in V4 canonical outputs.
- Data Center and Application Center remain internal data/research surfaces; independent public applications must not expose their raw column navigation.
- Targeted company, product, funding, and deployment backfill is an operational discovery queue. Search results remain leads until original-source capture, exact-span Claim extraction, and the responsible V4 gate pass.
- Same-date accepted collection is immutable reusable input: when source collection and the monitor quality gate have succeeded, any downstream retry must restore that artifact and must not recollect.
- Recollection is allowed only when the accepted artifact is missing or expired, the monitor quality gate did not pass, or the user explicitly requests recollection. The workflow/report must record the applicable reason.
- **Stepwise recovery is mandatory:** never restart the complete collection-and-production pipeline merely because a downstream stage failed. Restore the latest accepted intake/raw artifact, identify the first failed stage, repair or rerun only that stage and its dependent stages, and preserve successful upstream outputs. Each retry must state the reused artifact/run and the stage being resumed; a full recollection requires an explicit, recorded exception under the rule above.

### Funding Insights publication

- **A funding card is not complete when it only exists in the repository.** Every accepted funding-card generation must also build and publish the Funding Insights frontstage to the public financing site (`https://www.zkdlj.vip/`), then verify the deployed endpoint returns HTTP 200 and its `latest_date` matches the card run date.
- The completion chain is: funding-card gate -> atomic application projections -> commit/merge to `main` -> internal GitHub Pages deployment -> independent Funding Portal atomic VPS release -> live website and Mini Program data parity check. Pages success alone is `awaiting_portal`, not public-product completion. A superseding Pages run must successfully deploy the required commit or a verified descendant.
- If site publication or live verification fails, report the funding task as incomplete and resume from the failed publication stage; do not recollect accepted raw data.

### Historical V3 Recovery

Read:

1. `context/07-v3-intelligence-generation-rules.md`
2. `context/05-daily-monitoring.md`
3. `context/06-execution-harness.md`
4. the explicit historical Git commit or tag requested by the user

Archive rules:

- Do not create new Raw candidate Markdown, Pool candidate Markdown, Signal Cards, V3 desk JSON, graph JSON, or legacy mappings.
- Historical V3 payloads are not present in the working tree. Recovery must use an explicit Git ref in an isolated temporary worktree.
- Current production uses immutable original snapshots plus `SOURCE-INTAKE-V1`.
- Historical recovery must never restore files into current production paths or make them discoverable by automation.

### Relationship Graph / Historical Trend Candidate Audit

Read:

1. `context/07-v3-intelligence-generation-rules.md`
2. the explicit Git ref containing the historical Cards
3. related historical tool only when the user explicitly requests a historical/manual review

Rules:

- Archived relationship graphs use historical Card nodes and must never be promoted into RELATION-V2.1.
- Trend candidates and explicit no-decision shells are historical/manual research artifacts, not daily production outputs or publication gates.
- A single article, opinion, or funding event cannot form a trend.
- Builders viewpoints must not be used as evidence.

### Enterprise AI / FDE Lens

Read:

1. `agent-workflow/skills/guanlan-fde-data-projection/SKILL.md`
2. `context/12-data-center-v4.md`
3. current V4 FDE generator and integrity gate
4. `agent-workflow/tools/build-guanlan-vault.mjs`

Rules:

- FDE is an independent V4 implementation projection.
- Every public FDE item must include source-bounded demand / service / result analysis.
- FDE follows the V4 evidence boundary: English title translation and source-backed fact extraction resolve through SourceArtifact, RawDocument, accepted Claims, and the FDE projection.
- Missing FDE title/fact fields are repaired in V4 intake/extraction/projection, not through archived Cards.
- If the source does not disclose implementation results, state that explicitly instead of inventing ROI or production outcome.
- FDE detail openability is owned by the FDE skill. Its readable knowledge projection is rebuilt into `60-知识资产/FDE/企业 AI 案例` by the Guanlan Vault builder, not by generic Business Signals Card repair.

### UI / Page Work

Read:

1. `context/00-current-state.md`
2. `context/02-vi-style.md`
3. `context/frontstage-page-contracts.md`
4. target page or script

Field discipline:

- Do not expose a frontstage page field unless it is necessary for user understanding or decision-making.
- Keep auxiliary, diagnostic, operational, routing, threshold, gate, and backend-only fields in the backend unless the user confirms that the field has high commercial value for the frontstage.
- Before adding a new visible field, first consider whether the same content can be presented by merging, renaming, tightening, or improving an existing field.
- A new visible field should have clear commercial judgment value, source-backed content, and a distinct role that existing fields cannot cover.

### Hermes Inbox / Repair Work

Read:

1. `context/11-hermes-daily-supervision-instructions.md`
2. `context/10-experience-automation.md`
3. open production incidents with `npm run inbox:incidents -- --status=open --latest=false`
4. the linked `report_path` and failed gate or lane script

Rules:

- Treat production incident items as the active repair queue for repeated monitoring, publishing, and data-quality failures. Retired Hermes inbox items and old run reports are recovered from Git history only.
- Repair the smallest script, rule, gate, eval, memory, or data build path that caused the incident.
- Do not close a recurring issue by only editing same-day data.
- Do not mark a production incident resolved until validation and a prevention artifact are recorded.
- Close resolved items with `npm run resolve:incident -- --file=<inbox-file> --fix-commit=<commit-or-pending> --validation=<check> --prevention=<gate|eval|memory|context|not-needed>`.

## Conflict Order

1. Current user instruction.
2. Current `context/` file.
3. Current task-specific skill.
4. Current code and data.
5. Historical reports and closeouts.

Historical reports prove what happened; they are not current execution truth.

## Delivery

After completing work, report:

- changed files;
- what changed;
- validation performed;
- remaining risk or follow-up.
