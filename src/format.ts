"use strict";

import powerbi from "powerbi-visuals-api";

import VisualTooltipDataItem = powerbi.extensibility.VisualTooltipDataItem;

import { Activity, GroupNode, ExtraField } from "./dataModel";
import { safeLocale } from "./timeScale";

export class Formatter {
    private date: Intl.DateTimeFormat;
    private dateLong: Intl.DateTimeFormat;
    private number: Intl.NumberFormat;
    private percent: Intl.NumberFormat;

    constructor(locale: string) {
        const loc = safeLocale(locale);
        this.date = new Intl.DateTimeFormat(loc, { day: "2-digit", month: "short", year: "2-digit" });
        this.dateLong = new Intl.DateTimeFormat(loc, { day: "numeric", month: "short", year: "numeric" });
        this.number = new Intl.NumberFormat(loc, { maximumFractionDigits: 2 });
        this.percent = new Intl.NumberFormat(loc, { style: "percent", maximumFractionDigits: 0 });
    }

    shortDate(d: Date | null): string {
        return d ? this.date.format(d) : "";
    }

    longDate(d: Date | null): string {
        return d ? this.dateLong.format(d) : "";
    }

    pct(p: number | null): string {
        return p === null ? "" : this.percent.format(p);
    }

    num(n: number | null): string {
        return n === null ? "" : this.number.format(n);
    }

    /** Finish variance, e.g. "+12d" (late) or "−3d" (early). */
    variance(v: number | null): string {
        if (v === null) {
            return "";
        }
        if (v === 0) {
            return "0d";
        }
        return v > 0 ? `+${v}d` : `−${Math.abs(v)}d`;
    }

    days(n: number | null): string {
        return n === null ? "" : `${this.number.format(n)}d`;
    }

    extra(field: ExtraField): string {
        const v = field.value;
        if (v === null || v === undefined) {
            return "";
        }
        if (v instanceof Date) {
            return this.longDate(v);
        }
        if (typeof v === "number") {
            if (field.format && field.format.indexOf("%") >= 0) {
                return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(v);
            }
            return this.number.format(v);
        }
        return String(v);
    }
}

export function activityTooltip(a: Activity, f: Formatter, wbsNames: string[]): VisualTooltipDataItem[] {
    const items: VisualTooltipDataItem[] = [];
    const push = (displayName: string, value: string) => {
        if (value !== "") {
            items.push({ displayName, value });
        }
    };
    push("Activity", a.activityId ? `${a.activityId} · ${a.name}` : a.name);
    a.wbsPath.forEach((p, i) => push(wbsNames[i] || `WBS ${i + 1}`, p));
    if (a.status) {
        push("Status", a.status);
    }
    if (a.isMilestone) {
        push("Milestone", f.longDate(a.finish ?? a.start));
        push("Baseline", f.longDate(a.baselineFinish ?? a.baselineStart));
    } else {
        push("Start", f.longDate(a.start));
        push("Finish", f.longDate(a.finish));
        push("Baseline start", f.longDate(a.baselineStart));
        push("Baseline finish", f.longDate(a.baselineFinish));
    }
    if (a.variance !== null) {
        push("Finish variance", a.variance === 0 ? "On baseline" : `${f.variance(a.variance)} (${a.variance > 0 ? "late" : "early"})`);
    }
    push("% complete", f.pct(a.percentComplete));
    push("Total float", f.days(a.totalFloat));
    if (a.isCritical) {
        push("Critical", "Yes");
    }
    for (const e of a.extras) {
        push(e.displayName, f.extra(e));
    }
    return items;
}

export function groupTooltip(g: GroupNode, f: Formatter): VisualTooltipDataItem[] {
    const items: VisualTooltipDataItem[] = [{ displayName: "WBS", value: g.label }];
    const push = (displayName: string, value: string) => {
        if (value !== "") {
            items.push({ displayName, value });
        }
    };
    push("Activities", String(g.activityCount));
    push("Start", f.longDate(g.start));
    push("Finish", f.longDate(g.finish));
    push("Baseline finish", f.longDate(g.baselineFinish));
    if (g.variance !== null) {
        push("Finish variance", g.variance === 0 ? "On baseline" : `${f.variance(g.variance)} (${g.variance > 0 ? "late" : "early"})`);
    }
    push("% complete (duration-weighted)", f.pct(g.percentComplete));
    if (g.isCritical) {
        push("Contains critical activities", "Yes");
    }
    return items;
}

const RAG: Array<[RegExp, string]> = [
    [/^(red|r|late|behind|delayed|overdue|critical|off track)$/i, "#C4314B"],
    [/^(amber|a|yellow|y|at risk|warning|watch)$/i, "#E8A33D"],
    [/^(green|g|on track|ontrack|ahead|ok)$/i, "#2E8540"],
    [/^(complete|completed|done|finished|closed)$/i, "#6B7A8F"],
    [/^(not started|planned|future)$/i, "#9AA5B1"]
];

export function statusColor(status: string | null, fallback: (s: string) => string, defaultColor: string): string {
    if (!status) {
        return defaultColor;
    }
    const trimmed = status.trim();
    for (const [re, color] of RAG) {
        if (re.test(trimmed)) {
            return color;
        }
    }
    return fallback(trimmed);
}

export function withAlpha(color: string, alpha: number): string {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
    if (!m) {
        return color;
    }
    let hex = m[1];
    if (hex.length === 3) {
        hex = hex.split("").map(c => c + c).join("");
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
