"use strict";

import powerbi from "powerbi-visuals-api";

import DataView = powerbi.DataView;
import DataViewCategoryColumn = powerbi.DataViewCategoryColumn;
import DataViewValueColumn = powerbi.DataViewValueColumn;
import PrimitiveValue = powerbi.PrimitiveValue;
import ISelectionId = powerbi.visuals.ISelectionId;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;

import { addDays, diffDays, isMidnight } from "./timeScale";

export interface ExtraField {
    displayName: string;
    value: PrimitiveValue;
    format?: string;
}

export interface Activity {
    index: number;
    selectionId: ISelectionId;
    key: string;
    wbsPath: string[];
    activityId: string | null;
    name: string;
    status: string | null;
    start: Date | null;
    finish: Date | null;
    baselineStart: Date | null;
    baselineFinish: Date | null;
    percentComplete: number | null; // 0..1
    totalFloat: number | null;
    isCritical: boolean;
    isMilestone: boolean;
    /** Finish variance in calendar days (positive = late), null if no baseline finish. */
    variance: number | null;
    /** Cross-highlight from another visual: false when other rows are highlighted and this one isn't. */
    highlighted: boolean;
    extras: ExtraField[];
}

export interface GroupNode {
    key: string;
    label: string;
    level: number;
    children: GroupNode[];
    activities: Activity[];
    start: Date | null;
    finish: Date | null;
    baselineStart: Date | null;
    baselineFinish: Date | null;
    percentComplete: number | null;
    variance: number | null;
    isCritical: boolean;
    activityCount: number;
    firstIndex: number;
}

export interface ScheduleModel {
    activities: Activity[];
    root: GroupNode;
    wbsLevels: number;
    wbsNames: string[];
    has: {
        activityId: boolean;
        status: boolean;
        start: boolean;
        finish: boolean;
        baseline: boolean;
        percent: boolean;
        float: boolean;
    };
    dataDate: Date | null;
    statuses: string[];
    hasHighlights: boolean;
    totalActivities: number;
    shownActivities: number;
}

export interface ParseOptions {
    floatThreshold: number;
    sortBy: string;
    maxActivities: number; // 0 = unlimited
}

const PATH_SEP = "\u001f";
const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

export function toDate(v: PrimitiveValue): Date | null {
    if (v === null || v === undefined || v === "") {
        return null;
    }
    if (v instanceof Date) {
        return isNaN(v.getTime()) ? null : v;
    }
    if (typeof v === "number") {
        // Only accept epoch-millisecond values; small numbers are almost certainly not dates.
        if (Math.abs(v) < 1e10) {
            return null;
        }
        const d = new Date(v);
        return isNaN(d.getTime()) ? null : d;
    }
    if (typeof v === "string") {
        const d = new Date(v);
        return isNaN(d.getTime()) ? null : d;
    }
    return null;
}

export function toNumber(v: PrimitiveValue): number | null {
    if (v === null || v === undefined || v === "") {
        return null;
    }
    if (typeof v === "number") {
        return isFinite(v) ? v : null;
    }
    if (typeof v === "boolean") {
        return v ? 1 : 0;
    }
    if (typeof v === "string") {
        const n = parseFloat(v.replace(/[%,\s]/g, ""));
        return isFinite(n) ? n : null;
    }
    return null;
}

const TRUTHY = new Set(["1", "true", "yes", "y", "x", "critical", "milestone"]);

export function toBool(v: PrimitiveValue): boolean {
    if (v === null || v === undefined) {
        return false;
    }
    if (typeof v === "boolean") {
        return v;
    }
    if (typeof v === "number") {
        return v !== 0;
    }
    return TRUTHY.has(String(v).trim().toLowerCase());
}

function asText(v: PrimitiveValue): string | null {
    if (v === null || v === undefined || v === "") {
        return null;
    }
    if (v instanceof Date) {
        return v.toLocaleDateString();
    }
    return String(v);
}

function hasRole(source: powerbi.DataViewMetadataColumn, role: string): boolean {
    return !!(source.roles && source.roles[role]);
}

function minDate(a: Date | null, b: Date | null): Date | null {
    if (!a) {
        return b;
    }
    if (!b) {
        return a;
    }
    return a.getTime() <= b.getTime() ? a : b;
}

function maxDate(a: Date | null, b: Date | null): Date | null {
    if (!a) {
        return b;
    }
    if (!b) {
        return a;
    }
    return a.getTime() >= b.getTime() ? a : b;
}

function newGroup(key: string, label: string, level: number, firstIndex: number): GroupNode {
    return {
        key, label, level, firstIndex,
        children: [], activities: [],
        start: null, finish: null, baselineStart: null, baselineFinish: null,
        percentComplete: null, variance: null, isCritical: false, activityCount: 0
    };
}

/** Effective end of an activity on the timeline (inclusive finishes run to the end of the day). */
export function barEnd(finish: Date, inclusive: boolean): Date {
    return inclusive && isMidnight(finish) ? addDays(finish, 1) : finish;
}

function compareActivities(sortBy: string): (a: Activity, b: Activity) => number {
    const byIndex = (a: Activity, b: Activity) => a.index - b.index;
    switch (sortBy) {
        case "id":
            return (a, b) => naturalCompare(a.activityId ?? a.name, b.activityId ?? b.name) || byIndex(a, b);
        case "name":
            return (a, b) => naturalCompare(a.name, b.name) || byIndex(a, b);
        case "data":
            return byIndex;
        default:
            return (a, b) => {
                const sa = (a.start ?? a.finish)?.getTime() ?? Number.MAX_SAFE_INTEGER;
                const sb = (b.start ?? b.finish)?.getTime() ?? Number.MAX_SAFE_INTEGER;
                if (sa !== sb) {
                    return sa - sb;
                }
                const fa = (a.finish ?? a.start)?.getTime() ?? Number.MAX_SAFE_INTEGER;
                const fb = (b.finish ?? b.start)?.getTime() ?? Number.MAX_SAFE_INTEGER;
                return fa - fb || byIndex(a, b);
            };
    }
}

function compareGroups(sortBy: string): (a: GroupNode, b: GroupNode) => number {
    switch (sortBy) {
        case "id":
        case "name":
            return (a, b) => naturalCompare(a.label, b.label) || a.firstIndex - b.firstIndex;
        case "data":
            return (a, b) => a.firstIndex - b.firstIndex;
        default:
            return (a, b) => {
                const sa = a.start?.getTime() ?? Number.MAX_SAFE_INTEGER;
                const sb = b.start?.getTime() ?? Number.MAX_SAFE_INTEGER;
                return sa - sb || a.firstIndex - b.firstIndex;
            };
    }
}

function rollUp(node: GroupNode, sortBy: string): void {
    for (const child of node.children) {
        rollUp(child, sortBy);
    }

    const members: Array<GroupNode | Activity> = [...node.children, ...node.activities];
    let weightSum = 0;
    let weightedPct = 0;
    let plainPctSum = 0;
    let plainPctCount = 0;
    let count = 0;

    for (const child of node.children) {
        node.start = minDate(node.start, child.start);
        node.finish = maxDate(node.finish, child.finish);
        node.baselineStart = minDate(node.baselineStart, child.baselineStart);
        node.baselineFinish = maxDate(node.baselineFinish, child.baselineFinish);
        node.isCritical = node.isCritical || child.isCritical;
        count += child.activityCount;
    }
    for (const a of node.activities) {
        node.start = minDate(node.start, a.start ?? a.finish);
        node.finish = maxDate(node.finish, a.finish ?? a.start);
        node.baselineStart = minDate(node.baselineStart, a.baselineStart ?? a.baselineFinish);
        node.baselineFinish = maxDate(node.baselineFinish, a.baselineFinish ?? a.baselineStart);
        node.isCritical = node.isCritical || a.isCritical;
        count += 1;
    }
    node.activityCount = count;

    // Duration-weighted % complete across everything beneath this node.
    const collect = (n: GroupNode | Activity): void => {
        if ("activities" in n) {
            n.children.forEach(collect);
            n.activities.forEach(collect);
            return;
        }
        if (n.percentComplete === null) {
            return;
        }
        plainPctSum += n.percentComplete;
        plainPctCount += 1;
        if (n.isMilestone || !n.start || !n.finish) {
            return;
        }
        const w = Math.max(1, diffDays(n.start, n.finish) + 1);
        weightSum += w;
        weightedPct += w * n.percentComplete;
    };
    members.forEach(collect);
    node.percentComplete = weightSum > 0 ? weightedPct / weightSum : (plainPctCount > 0 ? plainPctSum / plainPctCount : null);
    node.variance = node.finish && node.baselineFinish ? diffDays(node.baselineFinish, node.finish) : null;

    node.children.sort(compareGroups(sortBy));
    node.activities.sort(compareActivities(sortBy));
}

export function parseSchedule(dataView: DataView | undefined, host: IVisualHost, opts: ParseOptions): ScheduleModel | null {
    const categorical = dataView?.categorical;
    const categories: DataViewCategoryColumn[] = categorical?.categories ?? [];
    const values: DataViewValueColumn[] = (categorical?.values ?? []) as DataViewValueColumn[];

    const taskCol = categories.find(c => hasRole(c.source, "task"));
    if (!taskCol) {
        return null;
    }
    const wbsCols = categories.filter(c => hasRole(c.source, "wbs"));
    const idCol = categories.find(c => hasRole(c.source, "taskId"));
    const statusCol = categories.find(c => hasRole(c.source, "status"));
    const selectionCols = [...wbsCols, idCol, taskCol, statusCol].filter((c): c is DataViewCategoryColumn => !!c);
    const uniqueSelectionCols = selectionCols.filter((c, i) => selectionCols.indexOf(c) === i);

    const valueFor = (role: string) => values.find(v => hasRole(v.source, role));
    const startCol = valueFor("start");
    const finishCol = valueFor("finish");
    const blStartCol = valueFor("baselineStart");
    const blFinishCol = valueFor("baselineFinish");
    const pctCol = valueFor("percentComplete");
    const floatCol = valueFor("totalFloat");
    const critCol = valueFor("isCritical");
    const msCol = valueFor("isMilestone");
    const ddCol = valueFor("dataDate");
    const tooltipCols = values.filter(v => hasRole(v.source, "tooltips"));
    const highlightCols = values.filter(v => Array.isArray(v.highlights));
    const hasHighlights = highlightCols.length > 0;

    const rowCount = taskCol.values.length;
    const raw: Activity[] = [];
    let dataDate: Date | null = null;
    let pctScaleIs100 = false;
    const statusSet = new Set<string>();

    for (let i = 0; i < rowCount; i++) {
        let builder = host.createSelectionIdBuilder();
        for (const col of uniqueSelectionCols) {
            builder = builder.withCategory(col, i);
        }
        const selectionId = builder.createSelectionId();

        const start = startCol ? toDate(startCol.values[i]) : null;
        const finish = finishCol ? toDate(finishCol.values[i]) : null;
        const baselineStart = blStartCol ? toDate(blStartCol.values[i]) : null;
        const baselineFinish = blFinishCol ? toDate(blFinishCol.values[i]) : null;
        const rawPct = pctCol ? toNumber(pctCol.values[i]) : null;
        if (rawPct !== null && rawPct > 1.5) {
            pctScaleIs100 = true;
        }
        const totalFloat = floatCol ? toNumber(floatCol.values[i]) : null;

        let isMilestone: boolean;
        if (msCol) {
            isMilestone = toBool(msCol.values[i]);
        } else {
            isMilestone = !!start && !!finish && start.getTime() === finish.getTime();
        }
        if ((start && !finish) || (!start && finish)) {
            isMilestone = true;
        }

        const flagCritical = critCol ? toBool(critCol.values[i]) : false;
        const floatCritical = totalFloat !== null && totalFloat <= opts.floatThreshold;
        const status = statusCol ? asText(statusCol.values[i]) : null;
        if (status) {
            statusSet.add(status);
        }
        if (ddCol) {
            dataDate = maxDate(dataDate, toDate(ddCol.values[i]));
        }

        const extras: ExtraField[] = tooltipCols.map(col => ({
            displayName: col.source.displayName,
            value: col.values[i],
            format: col.source.format
        }));

        const wbsPath = wbsCols.map(c => asText(c.values[i]) ?? "(Blank)");
        const name = asText(taskCol.values[i]) ?? "(Blank)";
        const activityId = idCol ? asText(idCol.values[i]) : null;
        const variance = baselineFinish && (finish ?? start) ? diffDays(baselineFinish, (finish ?? start) as Date) : null;

        raw.push({
            index: i,
            selectionId,
            key: selectionId.getKey ? selectionId.getKey() : String(i),
            wbsPath,
            activityId,
            name,
            status,
            start: start ?? (isMilestone ? finish : null),
            finish: finish ?? (isMilestone ? start : null),
            baselineStart,
            baselineFinish,
            percentComplete: rawPct,
            totalFloat,
            isCritical: flagCritical || floatCritical,
            isMilestone,
            variance,
            highlighted: !hasHighlights || highlightCols.some(c => {
                const h = (c.highlights as PrimitiveValue[])[i];
                return h !== null && h !== undefined;
            }),
            extras
        });
    }

    for (const a of raw) {
        if (a.percentComplete !== null) {
            const p = pctScaleIs100 ? a.percentComplete / 100 : a.percentComplete;
            a.percentComplete = Math.max(0, Math.min(1, p));
        }
        // Completed work can't drive the remaining critical path, so float-based criticality stops at 100%.
        // An explicit Critical flag from the scheduling tool is always respected.
        const flagged = critCol ? toBool(critCol.values[a.index]) : false;
        if (!flagged && a.isCritical && a.percentComplete !== null && a.percentComplete >= 1) {
            a.isCritical = false;
        }
    }

    // Licence-limited preview keeps the earliest activities so the picture still makes sense.
    let kept = raw;
    if (opts.maxActivities > 0 && raw.length > opts.maxActivities) {
        kept = [...raw].sort(compareActivities("start")).slice(0, opts.maxActivities);
        kept.sort((a, b) => a.index - b.index);
    }

    const root = newGroup("", "", -1, 0);
    const groupIndex = new Map<string, GroupNode>();
    for (const a of kept) {
        let parent = root;
        for (let level = 0; level < a.wbsPath.length; level++) {
            const key = a.wbsPath.slice(0, level + 1).join(PATH_SEP);
            let node = groupIndex.get(key);
            if (!node) {
                node = newGroup(key, a.wbsPath[level], level, a.index);
                groupIndex.set(key, node);
                parent.children.push(node);
            }
            parent = node;
        }
        parent.activities.push(a);
    }
    rollUp(root, opts.sortBy);

    return {
        activities: kept,
        root,
        wbsLevels: wbsCols.length,
        wbsNames: wbsCols.map(c => c.source.displayName),
        has: {
            activityId: !!idCol,
            status: !!statusCol,
            start: !!startCol,
            finish: !!finishCol,
            baseline: !!blFinishCol || !!blStartCol,
            percent: !!pctCol,
            float: !!floatCol
        },
        dataDate,
        statuses: Array.from(statusSet),
        hasHighlights,
        totalActivities: raw.length,
        shownActivities: kept.length
    };
}

export type Row =
    | { kind: "group"; node: GroupNode; collapsed: boolean }
    | { kind: "activity"; activity: Activity; depth: number };

/** Flattens the WBS tree into display rows, honouring collapsed groups. */
export function flattenRows(model: ScheduleModel, showSummary: boolean, collapsed: Set<string>, sortBy: string): Row[] {
    const rows: Row[] = [];
    if (!showSummary || model.wbsLevels === 0) {
        const all = [...model.activities].sort(compareActivities(sortBy));
        // Keep WBS order as the primary key when summaries are hidden but WBS is present.
        if (model.wbsLevels > 0) {
            const order = new Map<Activity, number>();
            let n = 0;
            const walk = (g: GroupNode): void => {
                g.children.forEach(walk);
                g.activities.forEach(a => order.set(a, n++));
            };
            walk(model.root);
            all.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
        }
        for (const a of all) {
            rows.push({ kind: "activity", activity: a, depth: 0 });
        }
        return rows;
    }

    const walk = (g: GroupNode): void => {
        for (const child of g.children) {
            const isCollapsed = collapsed.has(child.key);
            rows.push({ kind: "group", node: child, collapsed: isCollapsed });
            if (!isCollapsed) {
                walk(child);
            }
        }
        for (const a of g.activities) {
            rows.push({ kind: "activity", activity: a, depth: g.level + 1 });
        }
    };
    walk(model.root);
    return rows;
}

export function allGroupKeys(model: ScheduleModel): string[] {
    const keys: string[] = [];
    const walk = (g: GroupNode): void => {
        for (const c of g.children) {
            keys.push(c.key);
            walk(c);
        }
    };
    walk(model.root);
    return keys;
}

export function activitiesUnder(node: GroupNode): Activity[] {
    const out: Activity[] = [];
    const walk = (g: GroupNode): void => {
        g.children.forEach(walk);
        out.push(...g.activities);
    };
    walk(node);
    return out;
}
