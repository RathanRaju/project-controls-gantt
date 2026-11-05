"use strict";

import powerbi from "powerbi-visuals-api";
import { formattingSettings } from "powerbi-visuals-utils-formattingmodel";

import Card = formattingSettings.SimpleCard;
import Slice = formattingSettings.Slice;
import Model = formattingSettings.Model;

const sortItems: powerbi.IEnumMember[] = [
    { value: "start", displayName: "Start date" },
    { value: "id", displayName: "Activity ID / WBS code" },
    { value: "name", displayName: "Name" },
    { value: "data", displayName: "Data order" }
];

const colorByItems: powerbi.IEnumMember[] = [
    { value: "single", displayName: "Single colour" },
    { value: "status", displayName: "Status" }
];

const barLabelItems: powerbi.IEnumMember[] = [
    { value: "none", displayName: "None" },
    { value: "percent", displayName: "% complete" },
    { value: "variance", displayName: "Finish variance" },
    { value: "name", displayName: "Activity name" }
];

const scaleItems: powerbi.IEnumMember[] = [
    { value: "fit", displayName: "Fit to width" },
    { value: "day", displayName: "Days" },
    { value: "week", displayName: "Weeks" },
    { value: "month", displayName: "Months" },
    { value: "quarter", displayName: "Quarters" },
    { value: "year", displayName: "Years" }
];

class LayoutCard extends Card {
    rowHeight = new formattingSettings.NumUpDown({
        name: "rowHeight",
        displayName: "Row height (px)",
        value: 26,
        options: {
            minValue: { type: powerbi.visuals.ValidatorType.Min, value: 16 },
            maxValue: { type: powerbi.visuals.ValidatorType.Max, value: 60 }
        }
    });

    fontSize = new formattingSettings.NumUpDown({
        name: "fontSize",
        displayName: "Text size",
        value: 9,
        options: {
            minValue: { type: powerbi.visuals.ValidatorType.Min, value: 7 },
            maxValue: { type: powerbi.visuals.ValidatorType.Max, value: 16 }
        }
    });

    gridWidth = new formattingSettings.NumUpDown({
        name: "gridWidth",
        displayName: "Activity table width (px)",
        value: 520,
        options: {
            minValue: { type: powerbi.visuals.ValidatorType.Min, value: 120 },
            maxValue: { type: powerbi.visuals.ValidatorType.Max, value: 1200 }
        }
    });

    sortBy = new formattingSettings.ItemDropdown({
        name: "sortBy",
        displayName: "Sort activities by",
        items: sortItems,
        value: sortItems[0]
    });

    rowBanding = new formattingSettings.ToggleSwitch({
        name: "rowBanding",
        displayName: "Row banding",
        value: true
    });

    showLegend = new formattingSettings.ToggleSwitch({
        name: "showLegend",
        displayName: "Legend",
        value: true
    });

    name = "layout";
    displayName = "Layout";
    slices: Slice[] = [this.rowHeight, this.fontSize, this.gridWidth, this.sortBy, this.rowBanding, this.showLegend];
}

class ColumnsCard extends Card {
    showId = new formattingSettings.ToggleSwitch({ name: "showId", displayName: "Activity ID", value: true });
    showStart = new formattingSettings.ToggleSwitch({ name: "showStart", displayName: "Start", value: true });
    showFinish = new formattingSettings.ToggleSwitch({ name: "showFinish", displayName: "Finish", value: true });
    showBaselineFinish = new formattingSettings.ToggleSwitch({ name: "showBaselineFinish", displayName: "Baseline finish", value: false });
    showVariance = new formattingSettings.ToggleSwitch({ name: "showVariance", displayName: "Finish variance (days)", value: true });
    showPercent = new formattingSettings.ToggleSwitch({ name: "showPercent", displayName: "% complete", value: true });
    showFloat = new formattingSettings.ToggleSwitch({ name: "showFloat", displayName: "Total float", value: false });

    name = "columns";
    displayName = "Activity table columns";
    slices: Slice[] = [
        this.showId, this.showStart, this.showFinish, this.showBaselineFinish,
        this.showVariance, this.showPercent, this.showFloat
    ];
}

class BarsCard extends Card {
    colorBy = new formattingSettings.ItemDropdown({
        name: "colorBy",
        displayName: "Colour bars by",
        items: colorByItems,
        value: colorByItems[0]
    });

    barColor = new formattingSettings.ColorPicker({ name: "barColor", displayName: "Bar colour", value: { value: "#2F6FB3" } });

    highlightCritical = new formattingSettings.ToggleSwitch({
        name: "highlightCritical",
        displayName: "Highlight critical path",
        value: true
    });

    criticalColor = new formattingSettings.ColorPicker({ name: "criticalColor", displayName: "Critical colour", value: { value: "#C4314B" } });

    floatThreshold = new formattingSettings.NumUpDown({
        name: "floatThreshold",
        displayName: "Critical if float ≤ (days)",
        value: 0
    });

    milestoneColor = new formattingSettings.ColorPicker({ name: "milestoneColor", displayName: "Milestone colour", value: { value: "#1F2A44" } });

    inclusiveFinish = new formattingSettings.ToggleSwitch({
        name: "inclusiveFinish",
        displayName: "Finish date is inclusive (P6 / MS Project)",
        value: true
    });

    barLabel = new formattingSettings.ItemDropdown({
        name: "barLabel",
        displayName: "Label next to bar",
        items: barLabelItems,
        value: barLabelItems[1]
    });

    name = "bars";
    displayName = "Bars & milestones";
    slices: Slice[] = [
        this.colorBy, this.barColor, this.highlightCritical, this.criticalColor, this.floatThreshold,
        this.milestoneColor, this.inclusiveFinish, this.barLabel
    ];
}

class BaselineCard extends Card {
    show = new formattingSettings.ToggleSwitch({ name: "show", displayName: "Show baseline", value: true });
    baselineColor = new formattingSettings.ColorPicker({ name: "baselineColor", displayName: "Baseline colour", value: { value: "#A19F9D" } });
    lateColor = new formattingSettings.ColorPicker({ name: "lateColor", displayName: "Late (positive variance)", value: { value: "#C4314B" } });
    earlyColor = new formattingSettings.ColorPicker({ name: "earlyColor", displayName: "Early (negative variance)", value: { value: "#107C10" } });

    name = "baseline";
    displayName = "Baseline & variance";
    slices: Slice[] = [this.show, this.baselineColor, this.lateColor, this.earlyColor];
}

class SummaryCard extends Card {
    show = new formattingSettings.ToggleSwitch({ name: "show", displayName: "Show WBS summary rows", value: true });
    summaryColor = new formattingSettings.ColorPicker({ name: "summaryColor", displayName: "Summary bar colour", value: { value: "#3B3A39" } });
    startCollapsed = new formattingSettings.ToggleSwitch({ name: "startCollapsed", displayName: "Start collapsed", value: false });

    name = "summary";
    displayName = "WBS summary";
    slices: Slice[] = [this.show, this.summaryColor, this.startCollapsed];
}

class TimelineCard extends Card {
    scale = new formattingSettings.ItemDropdown({
        name: "scale",
        displayName: "Timescale",
        items: scaleItems,
        value: scaleItems[0]
    });

    showDataDate = new formattingSettings.ToggleSwitch({ name: "showDataDate", displayName: "Show data date line", value: true });
    todayIfNoDataDate = new formattingSettings.ToggleSwitch({ name: "todayIfNoDataDate", displayName: "Use today if no data date", value: true });
    dataDateColor = new formattingSettings.ColorPicker({ name: "dataDateColor", displayName: "Data date colour", value: { value: "#E3008C" } });
    shadeWeekends = new formattingSettings.ToggleSwitch({ name: "shadeWeekends", displayName: "Shade weekends (day scale)", value: true });
    showGridlines = new formattingSettings.ToggleSwitch({ name: "showGridlines", displayName: "Gridlines", value: true });

    name = "timeline";
    displayName = "Timeline";
    slices: Slice[] = [this.scale, this.showDataDate, this.todayIfNoDataDate, this.dataDateColor, this.shadeWeekends, this.showGridlines];
}

export class GanttSettingsModel extends Model {
    layout = new LayoutCard();
    columns = new ColumnsCard();
    bars = new BarsCard();
    baseline = new BaselineCard();
    summary = new SummaryCard();
    timeline = new TimelineCard();

    cards = [this.layout, this.columns, this.bars, this.baseline, this.summary, this.timeline];
}

/** Plain, resolved settings object the renderer works from. */
export interface ResolvedSettings {
    rowHeight: number;
    fontSize: number;          // in pt, as the format pane shows
    gridWidth: number;
    sortBy: string;
    rowBanding: boolean;
    showLegend: boolean;
    showId: boolean;
    showStart: boolean;
    showFinish: boolean;
    showBaselineFinish: boolean;
    showVariance: boolean;
    showPercent: boolean;
    showFloat: boolean;
    colorBy: string;
    barColor: string;
    highlightCritical: boolean;
    criticalColor: string;
    floatThreshold: number;
    milestoneColor: string;
    inclusiveFinish: boolean;
    barLabel: string;
    showBaseline: boolean;
    baselineColor: string;
    lateColor: string;
    earlyColor: string;
    showSummary: boolean;
    summaryColor: string;
    startCollapsed: boolean;
    scale: string;
    showDataDate: boolean;
    todayIfNoDataDate: boolean;
    dataDateColor: string;
    shadeWeekends: boolean;
    showGridlines: boolean;
}

function clamp(value: number, min: number, max: number, fallback: number): number {
    if (typeof value !== "number" || !isFinite(value)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, value));
}

function enumValue(member: powerbi.IEnumMember | undefined, fallback: string): string {
    return member && member.value !== undefined && member.value !== null ? String(member.value) : fallback;
}

export function resolveSettings(m: GanttSettingsModel): ResolvedSettings {
    return {
        rowHeight: clamp(m.layout.rowHeight.value, 16, 60, 26),
        fontSize: clamp(m.layout.fontSize.value, 7, 16, 9),
        gridWidth: clamp(m.layout.gridWidth.value, 120, 1200, 520),
        sortBy: enumValue(m.layout.sortBy.value, "start"),
        rowBanding: m.layout.rowBanding.value,
        showLegend: m.layout.showLegend.value,
        showId: m.columns.showId.value,
        showStart: m.columns.showStart.value,
        showFinish: m.columns.showFinish.value,
        showBaselineFinish: m.columns.showBaselineFinish.value,
        showVariance: m.columns.showVariance.value,
        showPercent: m.columns.showPercent.value,
        showFloat: m.columns.showFloat.value,
        colorBy: enumValue(m.bars.colorBy.value, "single"),
        barColor: m.bars.barColor.value.value || "#2F6FB3",
        highlightCritical: m.bars.highlightCritical.value,
        criticalColor: m.bars.criticalColor.value.value || "#C4314B",
        floatThreshold: clamp(m.bars.floatThreshold.value, -10000, 10000, 0),
        milestoneColor: m.bars.milestoneColor.value.value || "#1F2A44",
        inclusiveFinish: m.bars.inclusiveFinish.value,
        barLabel: enumValue(m.bars.barLabel.value, "percent"),
        showBaseline: m.baseline.show.value,
        baselineColor: m.baseline.baselineColor.value.value || "#A19F9D",
        lateColor: m.baseline.lateColor.value.value || "#C4314B",
        earlyColor: m.baseline.earlyColor.value.value || "#107C10",
        showSummary: m.summary.show.value,
        summaryColor: m.summary.summaryColor.value.value || "#3B3A39",
        startCollapsed: m.summary.startCollapsed.value,
        scale: enumValue(m.timeline.scale.value, "fit"),
        showDataDate: m.timeline.showDataDate.value,
        todayIfNoDataDate: m.timeline.todayIfNoDataDate.value,
        dataDateColor: m.timeline.dataDateColor.value.value || "#E3008C",
        shadeWeekends: m.timeline.shadeWeekends.value,
        showGridlines: m.timeline.showGridlines.value
    };
}

function luminance(hex: string): number | null {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) {
        return null;
    }
    const n = parseInt(m[1], 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * The near-black default summary and milestone colours disappear on dark report themes. While the user
 * hasn't chosen their own colours, swap them for light equivalents when the theme text colour is light.
 */
export function adaptToTheme(s: ResolvedSettings, foreground: string): ResolvedSettings {
    const lum = luminance(foreground);
    if (lum === null || lum < 0.6) {
        return s;
    }
    return {
        ...s,
        summaryColor: s.summaryColor.toUpperCase() === "#3B3A39" ? "#C8C6C4" : s.summaryColor,
        milestoneColor: s.milestoneColor.toUpperCase() === "#1F2A44" ? "#E1DFDD" : s.milestoneColor
    };
}
