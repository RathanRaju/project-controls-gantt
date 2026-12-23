# Project Controls Gantt

A Power BI custom visual for schedule reporting on capital projects: baseline vs forecast bars, finish
variance, critical path and float, data date line, milestones, and WBS roll-ups with duration-weighted
% complete.

Built by DataBert.

## Data fields

| Field well | Required | Notes |
|---|---|---|
| WBS / Phase | no | Up to 3 levels. Each level gets a collapsible summary row and roll-up bar. |
| Activity ID | no | P6 / MS Project activity ID. Used for sorting and shown in the table. |
| Activity name | **yes** | One row per activity. |
| Status (colour) | no | Colours bars when *Bars & milestones → Colour bars by = Status*. RAG words (Red/Amber/Green, Complete, Not started…) get matching colours. |
| Start / Finish | **at least one** | Forecast or actual dates. Set date columns to *Earliest*. |
| Baseline start / finish | no | Grey bar under each activity; drives finish variance (+late / −early). |
| % complete | no | 0–1 or 0–100, detected automatically. |
| Total float (days) | no | Float ≤ threshold (default 0) = critical. Completed activities are not flagged. |
| Critical flag | no | 1/0, True/False, Yes/No. Overrides float. |
| Milestone flag | no | Without it, Start = Finish is a milestone. |
| Data date | no | Vertical line + header tag. Falls back to today (toggle). |
| Tooltips | no | Extra fields shown on hover. |

Finish dates are treated as inclusive (P6 / MS Project style) by default: a task starting and finishing on
the same date-only day is one day long. Toggle under *Bars & milestones*.

## Build

Requires Node 18+ and the Power BI visuals CLI.

```bash
npm install -g powerbi-visuals-tools
npm install
npm run lint          # must be clean for certification
npm audit             # must report 0 high/moderate
pbiviz package        # -> dist/*.pbiviz
pbiviz start          # dev server for the Power BI service "Developer visual"
```

## Licensing

Licence enforcement uses Microsoft's Power BI Licensing API (AppSource "transactable" offer). Behaviour is
set in `src/licensing.ts`:

```ts
export const LICENCE_CONFIG = {
    enforce: true,                       // false only for a private DEV build
    unlicensedActivityLimit: 15,         // preview size for unlicensed users; 0 = block the whole visual
    allowUnsupportedEnvironments: true   // publish-to-web / Report Server / embedded can't check licences
};
```

Any Active or Warning (grace period) plan the user holds for this visual counts as licensed, including
Microsoft's one-month free trial. No plan ID needs hard-coding while there's a single plan.

**Never ship a store package with `enforce: false`.** For a DEV build, also change the GUID in
`pbiviz.json` so it can't collide with the store visual.

## Releasing an update

1. Bump `version` in `pbiviz.json` (four parts, e.g. `1.0.1.0`). **Never change the GUID.**
2. Don't remove or rename data roles or format properties in `capabilities.json` — that breaks existing reports.
3. `npm run lint && npm audit && pbiviz package`
4. Update the `certification` branch to match the submitted package.
5. Upload the new `.pbiviz` (and refreshed sample `.pbix`) in Partner Center → *Technical configuration*, then republish.

## Privacy

See [PRIVACY.md](PRIVACY.md). The visual runs entirely inside Power BI, makes no network requests and sends no data to DataBert.
