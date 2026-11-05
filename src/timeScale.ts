"use strict";

export const DAY_MS = 86400000;

export function startOfDay(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, days: number): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes(), d.getSeconds());
}

/** Whole calendar days from a to b (b − a), ignoring time of day and DST shifts. */
export function diffDays(a: Date, b: Date): number {
    const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((ub - ua) / DAY_MS);
}

export function isMidnight(d: Date): boolean {
    return d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0;
}

export type TimeUnit = "day" | "week" | "month" | "quarter" | "year";

/** Fixed pixels-per-day for each manual timescale. */
export const PX_PER_DAY: Record<string, number> = {
    day: 26,
    week: 5,
    month: 1.5,
    quarter: 0.5,
    year: 0.16
};

export class TimeScale {
    readonly width: number;

    constructor(readonly start: Date, readonly end: Date, readonly pxPerDay: number) {
        this.width = Math.max(1, Math.ceil(this.x(end)));
    }

    x(d: Date): number {
        return ((d.getTime() - this.start.getTime()) / DAY_MS) * this.pxPerDay;
    }
}

export interface Tick {
    date: Date;
    x: number;
    width: number;
    label: string;
}

export interface TickTiers {
    top: Tick[];
    bottom: Tick[];
    bottomUnit: TimeUnit;
}

function floorTo(d: Date, unit: TimeUnit): Date {
    switch (unit) {
        case "day":
            return startOfDay(d);
        case "week": {
            const day = (d.getDay() + 6) % 7; // Monday = 0
            return new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
        }
        case "month":
            return new Date(d.getFullYear(), d.getMonth(), 1);
        case "quarter":
            return new Date(d.getFullYear(), d.getMonth() - (d.getMonth() % 3), 1);
        default:
            return new Date(d.getFullYear(), 0, 1);
    }
}

function nextOf(d: Date, unit: TimeUnit): Date {
    switch (unit) {
        case "day":
            return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
        case "week":
            return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7);
        case "month":
            return new Date(d.getFullYear(), d.getMonth() + 1, 1);
        case "quarter":
            return new Date(d.getFullYear(), d.getMonth() + 3, 1);
        default:
            return new Date(d.getFullYear() + 1, 0, 1);
    }
}

export function pickUnits(pxPerDay: number): { top: TimeUnit | null; bottom: TimeUnit } {
    if (pxPerDay >= 16) {
        return { top: "month", bottom: "day" };
    }
    if (pxPerDay >= 3.5) {
        return { top: "month", bottom: "week" };
    }
    if (pxPerDay >= 0.9) {
        return { top: "year", bottom: "month" };
    }
    if (pxPerDay >= 0.25) {
        return { top: "year", bottom: "quarter" };
    }
    return { top: null, bottom: "year" };
}

export class DateLabels {
    private monthLong: Intl.DateTimeFormat;
    private monthShort: Intl.DateTimeFormat;

    constructor(locale: string) {
        const loc = safeLocale(locale);
        this.monthLong = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric" });
        this.monthShort = new Intl.DateTimeFormat(loc, { month: "short" });
    }

    label(d: Date, unit: TimeUnit, width: number, tier: "top" | "bottom"): string {
        switch (unit) {
            case "day":
                return width >= 14 ? String(d.getDate()) : "";
            case "week":
                return width >= 16 ? String(d.getDate()) : "";
            case "month": {
                if (tier === "top") {
                    if (width >= 100) {
                        return this.monthLong.format(d);
                    }
                    if (width >= 56) {
                        return `${this.monthShort.format(d)} ${d.getFullYear()}`;
                    }
                    return width >= 28 ? this.monthShort.format(d) : "";
                }
                const short = this.monthShort.format(d);
                if (width >= 26) {
                    return short;
                }
                return width >= 10 ? short.charAt(0) : "";
            }
            case "quarter":
                return width >= 22 ? `Q${Math.floor(d.getMonth() / 3) + 1}` : "";
            default:
                return width >= 30 ? String(d.getFullYear()) : (width >= 18 ? `'${String(d.getFullYear()).slice(2)}` : "");
        }
    }
}

export function safeLocale(locale: string): string {
    try {
        return Intl.DateTimeFormat.supportedLocalesOf([locale]).length ? locale : "en-GB";
    } catch {
        return "en-GB";
    }
}

function ticksFor(scale: TimeScale, unit: TimeUnit, labels: DateLabels, tier: "top" | "bottom"): Tick[] {
    const ticks: Tick[] = [];
    let cursor = floorTo(scale.start, unit);
    let guard = 0;
    while (cursor < scale.end && guard < 5000) {
        const next = nextOf(cursor, unit);
        const x0 = Math.max(0, scale.x(cursor));
        const x1 = Math.min(scale.width, scale.x(next));
        if (x1 > x0) {
            ticks.push({ date: cursor, x: x0, width: x1 - x0, label: labels.label(cursor, unit, x1 - x0, tier) });
        }
        cursor = next;
        guard++;
    }
    return ticks;
}

export function buildTicks(scale: TimeScale, labels: DateLabels): TickTiers {
    const units = pickUnits(scale.pxPerDay);
    return {
        top: units.top ? ticksFor(scale, units.top, labels, "top") : [],
        bottom: ticksFor(scale, units.bottom, labels, "bottom"),
        bottomUnit: units.bottom
    };
}
