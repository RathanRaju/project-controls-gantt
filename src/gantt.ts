"use strict";

import { Activity, GroupNode, Row, ScheduleModel, barEnd } from "./dataModel";
import { ResolvedSettings } from "./settings";
import { TimeScale, DateLabels, buildTicks, PX_PER_DAY, addDays, startOfDay, isMidnight, DAY_MS } from "./timeScale";
import { Formatter, statusColor, withAlpha } from "./format";
import { svg, html, text, clear } from "./dom";

export interface Theme {
    highContrast: boolean;
    foreground: string;
    background: string;
    selected: string;
}

export interface RenderInput {
    model: ScheduleModel;
    rows: Row[];
    settings: ResolvedSettings;
    width: number;
    height: number;
    locale: string;
    theme: Theme;
    selectedKeys: Set<string>;
    paletteColor: (key: string) => string;
    hiddenActivities: number;
}

export interface GanttEvents {
    activityClick(a: Activity, multi: boolean): void;
    groupToggle(g: GroupNode): void;
    groupSelect(g: GroupNode, multi: boolean): void;
    backgroundClick(): void;
    contextMenu(a: Activity | null, e: MouseEvent): void;
    hover(row: Row | null, e: MouseEvent): void;
}

interface Column {
    key: "id" | "name" | "start" | "finish" | "blFinish" | "variance" | "percent" | "float";
    title: string;
    width: number;
    align: "left" | "right" | "center";
}

interface Palette {
    text: string;
    textMuted: string;
    border: string;
    band: string;
    headerBg: string;
    gridline: string;
    gridlineStrong: string;
    weekend: string;
    hover: string;
}

const FONT_FAMILY = "'Segoe UI', wf_segoe-ui_normal, helvetica, arial, sans-serif";
const BUFFER_ROWS = 6;

export class GanttRenderer {
    private readonly root: HTMLElement;
    private readonly gridHeader: HTMLDivElement;
    private readonly timeHeaderWrap: HTMLDivElement;
    private readonly timeHeader: SVGSVGElement;
    private readonly gridViewport: HTMLDivElement;
    private readonly gridBody: HTMLDivElement;
    private readonly chartViewport: HTMLDivElement;
    private readonly chart: SVGSVGElement;
    private readonly staticLayer: SVGGElement;
    private readonly rowLayer: SVGGElement;
    private readonly overlayLayer: SVGGElement;
    private readonly footer: HTMLDivElement;
    private readonly message: HTMLDivElement;

    private input: RenderInput | null = null;
    private scale: TimeScale | null = null;
    private columns: Column[] = [];
    private fmt = new Formatter("en-GB");
    private pal: Palette = GanttRenderer.palette("#252423");
    private rowH = 26;
    private fontPx = 12;
    private gridW = 0;
    private bodyH = 0;
    private rendered = { from: -1, to: -1 };
    private lastScaleMode = "";

    constructor(container: HTMLElement, private readonly events: GanttEvents) {
        this.root = html("div", "pcg", container);
        this.gridHeader = html("div", "pcg-grid-header", this.root);
        this.timeHeaderWrap = html("div", "pcg-time-header", this.root);
        this.timeHeader = svg("svg", { "aria-hidden": "true" }, this.timeHeaderWrap);
        this.gridViewport = html("div", "pcg-grid-viewport", this.root);
        this.gridBody = html("div", "pcg-grid-body", this.gridViewport);
        this.gridBody.setAttribute("role", "grid");
        this.chartViewport = html("div", "pcg-chart-viewport", this.root);
        this.chart = svg("svg", { "aria-hidden": "true" }, this.chartViewport);
        this.staticLayer = svg("g", { "class": "pcg-static" }, this.chart);
        this.rowLayer = svg("g", { "class": "pcg-rows" }, this.chart);
        this.overlayLayer = svg("g", { "class": "pcg-overlay" }, this.chart);
        this.footer = html("div", "pcg-footer", this.root);
        this.message = html("div", "pcg-message", container);

        this.chartViewport.addEventListener("scroll", () => this.onScroll());
        this.gridViewport.addEventListener("wheel", (e: WheelEvent) => {
            if (Math.abs(e.deltaY) > 0) {
                this.chartViewport.scrollTop += e.deltaY;
                e.preventDefault();
            }
        }, { passive: false });
        this.chart.addEventListener("click", (e: MouseEvent) => {
            if (!(e.target as Element).closest(".pcg-row-g")) {
                this.events.backgroundClick();
            }
        });
        this.gridViewport.addEventListener("click", (e: MouseEvent) => {
            if (!(e.target as Element).closest(".pcg-row")) {
                this.events.backgroundClick();
            }
        });
        this.root.addEventListener("contextmenu", (e: MouseEvent) => {
            if (!(e.target as Element).closest(".pcg-row, .pcg-row-g")) {
                e.preventDefault();
                this.events.contextMenu(null, e);
            }
        });
    }

    static palette(fg: string): Palette {
        return {
            text: fg,
            textMuted: withAlpha(fg, 0.68),
            border: withAlpha(fg, 0.16),
            band: withAlpha(fg, 0.035),
            headerBg: withAlpha(fg, 0.05),
            gridline: withAlpha(fg, 0.07),
            gridlineStrong: withAlpha(fg, 0.18),
            weekend: withAlpha(fg, 0.045),
            hover: withAlpha(fg, 0.07)
        };
    }

    showMessage(title: string, lines: string[]): void {
        this.root.style.display = "none";
        this.message.style.display = "flex";
        clear(this.message);
        const box = html("div", "pcg-message-box", this.message);
        text(html("div", "pcg-message-title", box), title);
        for (const line of lines) {
            text(html("div", "pcg-message-line", box), line);
        }
    }

    hide(): void {
        this.root.style.display = "none";
        this.message.style.display = "none";
    }

    render(input: RenderInput): void {
        this.input = input;
        this.message.style.display = "none";
        this.root.style.display = "block";

        const s = input.settings;
        this.fmt = new Formatter(input.locale);
        this.pal = GanttRenderer.palette(input.theme.foreground);
        this.fontPx = Math.round(s.fontSize * 4 / 3);
        this.rowH = Math.max(s.rowHeight, this.fontPx + 8);
        const tierH = Math.max(18, this.fontPx + 8);
        const headerH = tierH * 2;
        const legendWanted = s.showLegend || input.hiddenActivities > 0;
        const footerH = legendWanted && input.height > 160 ? Math.max(20, this.fontPx + 10) : 0;

        // Activity table width: shrink on narrow visuals, drop entirely when tiny.
        let gridW = Math.min(s.gridWidth, Math.round(input.width * 0.55), Math.max(0, input.width - 160));
        if (gridW < 140) {
            gridW = 0;
        }
        this.gridW = gridW;
        this.columns = this.buildColumns(input.model, s, gridW);

        this.root.style.width = `${input.width}px`;
        this.root.style.height = `${input.height}px`;
        this.root.style.fontSize = `${this.fontPx}px`;
        this.root.style.fontFamily = FONT_FAMILY;
        this.root.style.color = this.pal.text;
        this.root.style.setProperty("--pcg-border", this.pal.border);
        this.root.style.setProperty("--pcg-hover", this.pal.hover);
        this.root.style.setProperty("--pcg-header-bg", this.pal.headerBg);
        this.root.style.setProperty("--pcg-muted", this.pal.textMuted);

        this.bodyH = Math.max(0, input.height - headerH - footerH);
        const contentH = input.rows.length * this.rowH;

        place(this.gridHeader, 0, 0, gridW, headerH);
        place(this.timeHeaderWrap, gridW, 0, input.width - gridW, headerH);
        place(this.gridViewport, 0, headerH, gridW, this.bodyH);
        place(this.chartViewport, gridW, headerH, input.width - gridW, this.bodyH);
        place(this.footer, 0, headerH + this.bodyH, input.width, footerH);
        this.gridHeader.style.display = gridW ? "block" : "none";
        this.gridViewport.style.display = gridW ? "block" : "none";
        this.footer.style.display = footerH ? "flex" : "none";

        // Set the content height first so the vertical scrollbar exists before we measure the free width.
        // (clientWidth already excludes the scrollbar; the current chart width doesn't affect it.)
        const keepScrollLeft = this.chartViewport.scrollLeft;
        this.chart.setAttribute("height", String(Math.max(contentH, 1)));
        const availW = Math.max(40, this.chartViewport.clientWidth || (input.width - gridW));

        this.scale = this.buildScale(input, availW);
        const chartW = this.scale.width;
        this.chart.setAttribute("width", String(chartW));
        this.chart.setAttribute("height", String(Math.max(contentH, this.bodyH)));
        this.gridBody.style.height = `${contentH}px`;
        this.timeHeader.setAttribute("width", String(chartW));
        this.timeHeader.setAttribute("height", String(headerH));

        this.drawGridHeader(headerH);
        this.drawTimeHeader(tierH);
        this.drawStatic(Math.max(contentH, this.bodyH));
        this.drawFooter(footerH);

        // When switching to a scrolling timescale, open it around the data date rather than at the far left.
        if (s.scale !== this.lastScaleMode) {
            this.lastScaleMode = s.scale;
            const dd = this.dataDate();
            this.chartViewport.scrollLeft = s.scale !== "fit" && dd ? Math.max(0, this.scale.x(dd) - availW * 0.35) : 0;
        } else {
            this.chartViewport.scrollLeft = keepScrollLeft;
        }

        this.rendered = { from: -1, to: -1 };
        this.onScroll(true);
    }

    // ---------------------------------------------------------------- layout

    private buildColumns(model: ScheduleModel, s: ResolvedSettings, gridW: number): Column[] {
        if (!gridW) {
            return [];
        }
        const k = this.fontPx / 12;
        const cols: Column[] = [];
        if (s.showId && model.has.activityId) {
            cols.push({ key: "id", title: "ID", width: Math.round(66 * k), align: "left" });
        }
        cols.push({ key: "name", title: "Activity", width: 0, align: "left" });
        if (s.showStart && model.has.start) {
            cols.push({ key: "start", title: "Start", width: Math.round(82 * k), align: "right" });
        }
        if (s.showFinish && model.has.finish) {
            cols.push({ key: "finish", title: "Finish", width: Math.round(82 * k), align: "right" });
        }
        if (s.showBaselineFinish && model.has.baseline) {
            cols.push({ key: "blFinish", title: "BL finish", width: Math.round(82 * k), align: "right" });
        }
        if (s.showVariance && model.has.baseline) {
            cols.push({ key: "variance", title: "Var", width: Math.round(50 * k), align: "right" });
        }
        if (s.showPercent && model.has.percent) {
            cols.push({ key: "percent", title: "%", width: Math.round(50 * k), align: "right" });
        }
        if (s.showFloat && model.has.float) {
            cols.push({ key: "float", title: "Float", width: Math.round(46 * k), align: "right" });
        }
        const fixed = cols.reduce((sum, c) => sum + c.width, 0);
        const name = cols.find(c => c.key === "name") as Column;
        name.width = Math.max(90, gridW - fixed);
        // If the fixed columns don't fit, drop them from the right until the name column has room.
        while (cols.reduce((sum, c) => sum + c.width, 0) > gridW && cols.length > 1) {
            const last = cols[cols.length - 1];
            if (last.key === "name") {
                break;
            }
            cols.pop();
            name.width = Math.max(90, gridW - cols.filter(c => c !== name).reduce((sum, c) => sum + c.width, 0));
        }
        return cols;
    }

    private buildScale(input: RenderInput, availW: number): TimeScale {
        const s = input.settings;
        let min = Infinity;
        let max = -Infinity;
        const consider = (d: Date | null) => {
            if (d) {
                min = Math.min(min, d.getTime());
                max = Math.max(max, d.getTime());
            }
        };
        for (const a of input.model.activities) {
            consider(a.start);
            consider(a.finish ? barEnd(a.finish, s.inclusiveFinish) : null);
            if (s.showBaseline) {
                consider(a.baselineStart);
                consider(a.baselineFinish ? barEnd(a.baselineFinish, s.inclusiveFinish) : null);
            }
        }
        const dd = this.dataDate();
        if (dd) {
            consider(dd);
        }
        if (!isFinite(min)) {
            const today = startOfDay(new Date()).getTime();
            min = today - 14 * DAY_MS;
            max = today + 14 * DAY_MS;
        }
        const spanDays = Math.max(1, (max - min) / DAY_MS);
        const padDays = Math.max(2, spanDays * 0.02);
        const start = startOfDay(new Date(min - padDays * DAY_MS));
        const coreDays = (max - start.getTime()) / DAY_MS + padDays;
        const labelRoom = s.barLabel === "none" ? 8 : Math.round(this.fontPx * 4.5);

        const fitPx = Math.max(0.02, (availW - labelRoom) / coreDays);
        const fixed = PX_PER_DAY[s.scale];
        const pxPerDay = s.scale === "fit" || !fixed ? fitPx : Math.max(fixed, fitPx);
        let endDays = coreDays + labelRoom / pxPerDay;
        if (endDays * pxPerDay < availW) {
            endDays = availW / pxPerDay;
        }
        const end = new Date(start.getTime() + endDays * DAY_MS);
        return new TimeScale(start, end, pxPerDay);
    }

    private dataDate(): Date | null {
        const input = this.input;
        if (!input || !input.settings.showDataDate) {
            return null;
        }
        if (input.model.dataDate) {
            return input.model.dataDate;
        }
        return input.settings.todayIfNoDataDate ? startOfDay(new Date()) : null;
    }

    // ---------------------------------------------------------------- headers & static layers

    private drawGridHeader(headerH: number): void {
        clear(this.gridHeader);
        if (!this.gridW) {
            return;
        }
        const row = html("div", "pcg-grid-header-row", this.gridHeader);
        row.style.height = `${headerH}px`;
        row.style.lineHeight = `${headerH}px`;
        let x = 0;
        for (const col of this.columns) {
            const cell = html("div", `pcg-cell pcg-${col.align}`, row);
            cell.style.left = `${x}px`;
            cell.style.width = `${col.width}px`;
            text(cell, col.title);
            x += col.width;
        }
    }

    private drawTimeHeader(tierH: number): void {
        const scale = this.scale as TimeScale;
        const input = this.input as RenderInput;
        const hc = input.theme.highContrast;
        clear(this.timeHeader);
        svg("rect", { x: 0, y: 0, width: scale.width, height: tierH * 2, fill: hc ? input.theme.background : this.pal.headerBg }, this.timeHeader);

        const ticks = buildTicks(scale, new DateLabels(input.locale));

        // Data date tag geometry first, so bottom-tier labels it would cover can be skipped.
        const dd = this.dataDate();
        let tag: { left: number; width: number; height: number; label: string } | null = null;
        if (dd) {
            const label = this.fmt.shortDate(dd);
            const w = Math.round(label.length * this.fontPx * 0.58) + 10;
            const x = scale.x(dd);
            tag = {
                left: Math.max(1, Math.min(scale.width - w - 1, x - w / 2)),
                width: w,
                height: Math.min(tierH - 4, this.fontPx + 6),
                label
            };
        }

        const tiers: Array<{ list: typeof ticks.top; y: number; strong: boolean }> = ticks.top.length
            ? [{ list: ticks.top, y: 0, strong: true }, { list: ticks.bottom, y: tierH, strong: false }]
            : [{ list: ticks.bottom, y: 0, strong: true }];
        const tierHeight = ticks.top.length ? tierH : tierH * 2;

        for (const tier of tiers) {
            for (const t of tier.list) {
                svg("line", {
                    x1: t.x + 0.5, x2: t.x + 0.5, y1: tier.y, y2: tier.y + tierHeight,
                    stroke: hc ? input.theme.foreground : this.pal.border, "stroke-width": 1
                }, this.timeHeader);
                // Only the lower tier shares space with the data date tag; a single tier draws its labels above it.
                const inTagTier = tag && ticks.top.length > 0 && !tier.strong;
                if (t.label && inTagTier && tag) {
                    const estW = t.label.length * this.fontPx * 0.6;
                    const lx0 = tier.strong ? t.x + 5 : t.x + t.width / 2 - estW / 2;
                    if (lx0 < tag.left + tag.width + 2 && lx0 + estW > tag.left - 2) {
                        continue;
                    }
                }
                if (t.label) {
                    const label = svg("text", {
                        x: tier.strong ? t.x + 5 : t.x + t.width / 2,
                        y: (ticks.top.length ? tier.y + tierHeight / 2 : tierH / 2) + this.fontPx * 0.35,
                        "text-anchor": tier.strong ? "start" : "middle",
                        fill: hc ? input.theme.foreground : (tier.strong ? this.pal.text : this.pal.textMuted),
                        "font-size": this.fontPx,
                        "font-weight": tier.strong ? 600 : 400
                    }, this.timeHeader);
                    text(label, t.label);
                }
            }
        }
        svg("line", {
            x1: 0, x2: scale.width, y1: tierH * 2 - 0.5, y2: tierH * 2 - 0.5,
            stroke: hc ? input.theme.foreground : this.pal.gridlineStrong
        }, this.timeHeader);
        if (ticks.top.length) {
            svg("line", { x1: 0, x2: scale.width, y1: tierH - 0.5, y2: tierH - 0.5, stroke: hc ? input.theme.foreground : this.pal.border }, this.timeHeader);
        }

        if (dd && tag) {
            const color = hc ? input.theme.foreground : input.settings.dataDateColor;
            const g = svg("g", { "class": "pcg-dd-tag" }, this.timeHeader);
            const title = svg("title", {}, g);
            text(title, `${input.model.dataDate ? "Data date" : "Today"}: ${this.fmt.longDate(dd)}`);
            svg("rect", { x: tag.left, y: tierH * 2 - tag.height - 3, width: tag.width, height: tag.height, rx: 3, fill: color }, g);
            const t = svg("text", {
                x: tag.left + tag.width / 2, y: tierH * 2 - 3 - tag.height / 2 + this.fontPx * 0.35,
                "text-anchor": "middle", fill: hc ? input.theme.background : "#FFFFFF",
                "font-size": Math.max(9, this.fontPx - 1), "font-weight": 600
            }, g);
            text(t, tag.label);
        }
    }

    private drawStatic(height: number): void {
        const scale = this.scale as TimeScale;
        const input = this.input as RenderInput;
        const s = input.settings;
        const hc = input.theme.highContrast;
        clear(this.staticLayer);
        clear(this.overlayLayer);

        const ticks = buildTicks(scale, new DateLabels(input.locale));
        if (ticks.bottomUnit === "day" && s.shadeWeekends && !hc) {
            let d = startOfDay(scale.start);
            let guard = 0;
            while (d < scale.end && guard < 6000) {
                const dow = d.getDay();
                if (dow === 0 || dow === 6) {
                    svg("rect", { x: scale.x(d), y: 0, width: scale.pxPerDay, height, fill: this.pal.weekend }, this.staticLayer);
                }
                d = addDays(d, 1);
                guard++;
            }
        }
        if (s.showGridlines) {
            for (const t of ticks.bottom) {
                svg("line", { x1: t.x + 0.5, x2: t.x + 0.5, y1: 0, y2: height, stroke: hc ? input.theme.foreground : this.pal.gridline, "stroke-opacity": hc ? 0.3 : 1 }, this.staticLayer);
            }
            for (const t of ticks.top) {
                svg("line", { x1: t.x + 0.5, x2: t.x + 0.5, y1: 0, y2: height, stroke: hc ? input.theme.foreground : this.pal.gridlineStrong, "stroke-opacity": hc ? 0.5 : 1 }, this.staticLayer);
            }
        }

        const dd = this.dataDate();
        if (dd) {
            const x = Math.round(scale.x(dd)) + 0.5;
            svg("line", {
                x1: x, x2: x, y1: 0, y2: height,
                stroke: hc ? input.theme.foreground : s.dataDateColor,
                "stroke-width": 1.5, "stroke-dasharray": "5 3", "pointer-events": "none"
            }, this.overlayLayer);
        }
    }

    private drawFooter(footerH: number): void {
        clear(this.footer);
        if (!footerH) {
            return;
        }
        const input = this.input as RenderInput;
        const s = input.settings;
        const m = input.model;
        const hc = input.theme.highContrast;
        this.footer.style.lineHeight = `${footerH}px`;

        const legend = html("div", "pcg-legend", this.footer);
        const item = (label: string, kind: "bar" | "progress" | "baseline" | "milestone" | "line" | "summary", color: string) => {
            const wrap = html("span", "pcg-legend-item", legend);
            const sw = html("span", `pcg-swatch pcg-swatch-${kind}`, wrap);
            if (kind === "line") {
                sw.style.borderLeftColor = color;
            } else if (kind === "bar") {
                sw.style.backgroundColor = hc ? input.theme.background : withAlpha(color, 0.38);
                sw.style.borderColor = hc ? input.theme.foreground : "transparent";
            } else {
                sw.style.backgroundColor = color;
            }
            text(html("span", "", wrap), label);
        };

        if (s.showLegend) {
            const fg = input.theme.foreground;
            if (s.colorBy === "status" && m.has.status && !hc) {
                for (const st of m.statuses.slice(0, 8)) {
                    item(st, "progress", statusColor(st, input.paletteColor, s.barColor));
                }
            } else {
                item("Remaining", "bar", hc ? fg : s.barColor);
                if (m.has.percent) {
                    item("Progress", "progress", hc ? fg : s.barColor);
                }
            }
            const hasCriticalInput = m.has.float || m.activities.some(a => a.isCritical);
            if (s.highlightCritical && hasCriticalInput && !hc) {
                item("Critical", "progress", s.criticalColor);
            }
            if (s.showBaseline && m.has.baseline) {
                item("Baseline", "baseline", hc ? fg : s.baselineColor);
            }
            if (m.activities.some(a => a.isMilestone)) {
                item("Milestone", "milestone", hc ? fg : s.milestoneColor);
            }
            if (s.showSummary && m.wbsLevels > 0) {
                item("WBS summary", "summary", hc ? fg : s.summaryColor);
            }
            const dd = this.dataDate();
            if (dd) {
                item(m.dataDate ? "Data date" : "Today", "line", hc ? fg : s.dataDateColor);
            }
        }

        if (input.hiddenActivities > 0) {
            const note = html("div", "pcg-count", this.footer);
            text(note, `Showing ${m.shownActivities} of ${m.totalActivities} activities`);
        }
    }

    // ---------------------------------------------------------------- rows (virtualised)

    private onScroll(force = false): void {
        const top = this.chartViewport.scrollTop;
        this.gridBody.style.transform = `translateY(${-top}px)`;
        this.timeHeader.style.transform = `translateX(${-this.chartViewport.scrollLeft}px)`;
        if (!this.input || !this.scale) {
            return;
        }
        const total = this.input.rows.length;
        const from = Math.max(0, Math.floor(top / this.rowH) - BUFFER_ROWS);
        const to = Math.min(total, Math.ceil((top + this.bodyH) / this.rowH) + BUFFER_ROWS);
        if (!force && from === this.rendered.from && to === this.rendered.to) {
            return;
        }
        this.rendered = { from, to };
        this.drawRows(from, to);
    }

    private drawRows(from: number, to: number): void {
        const input = this.input as RenderInput;
        clear(this.rowLayer);
        clear(this.gridBody);
        const anySelected = input.selectedKeys.size > 0;
        const highlighting = input.model.hasHighlights && input.model.activities.some(a => a.highlighted);
        for (let i = from; i < to; i++) {
            const row = input.rows[i];
            const dim = (anySelected && !this.isRowSelected(row)) || (highlighting && !this.isRowHighlighted(row));
            this.drawChartRow(row, i, dim);
            if (this.gridW) {
                this.drawGridRow(row, i, dim);
            }
        }
    }

    private isRowSelected(row: Row): boolean {
        const keys = (this.input as RenderInput).selectedKeys;
        if (row.kind === "activity") {
            return keys.has(row.activity.key);
        }
        const walk = (g: GroupNode): boolean =>
            g.activities.some(a => keys.has(a.key)) || g.children.some(walk);
        return walk(row.node);
    }

    private isRowHighlighted(row: Row): boolean {
        if (row.kind === "activity") {
            return row.activity.highlighted;
        }
        const walk = (g: GroupNode): boolean => g.activities.some(a => a.highlighted) || g.children.some(walk);
        return walk(row.node);
    }

    private barColorFor(a: Activity): string {
        const input = this.input as RenderInput;
        const s = input.settings;
        if (input.theme.highContrast) {
            return input.theme.foreground;
        }
        if (s.highlightCritical && a.isCritical) {
            return s.criticalColor;
        }
        if (s.colorBy === "status" && a.status) {
            return statusColor(a.status, input.paletteColor, s.barColor);
        }
        return s.barColor;
    }

    private drawGridRow(row: Row, i: number, dim: boolean): void {
        const input = this.input as RenderInput;
        const s = input.settings;
        const hc = input.theme.highContrast;
        const el = html("div", "pcg-row", this.gridBody);
        el.style.top = `${i * this.rowH}px`;
        el.style.height = `${this.rowH}px`;
        el.style.lineHeight = `${this.rowH}px`;
        el.setAttribute("role", "row");
        el.tabIndex = 0;
        if (s.rowBanding && i % 2 === 1 && !hc) {
            el.style.backgroundColor = this.pal.band;
        }
        if (dim) {
            el.style.opacity = "0.4";
        }

        const isGroup = row.kind === "group";
        if (isGroup) {
            el.classList.add("pcg-group");
            el.setAttribute("aria-expanded", String(!row.collapsed));
        } else if (row.activity.isCritical && s.highlightCritical && !hc) {
            const mark = html("div", "pcg-crit-mark", el);
            mark.style.backgroundColor = s.criticalColor;
        }

        let x = 0;
        for (const col of this.columns) {
            const cell = html("div", `pcg-cell pcg-${col.align}`, el);
            cell.style.left = `${x}px`;
            cell.style.width = `${col.width}px`;
            cell.setAttribute("role", "gridcell");
            this.fillCell(cell, col, row);
            x += col.width;
        }

        el.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            if (row.kind === "group") {
                this.events.groupToggle(row.node);
            } else {
                this.events.activityClick(row.activity, e.ctrlKey || e.metaKey);
            }
        });
        el.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (row.kind === "group") {
                    this.events.groupToggle(row.node);
                } else {
                    this.events.activityClick(row.activity, e.ctrlKey || e.metaKey);
                }
            }
        });
        this.bindHover(el, row);
    }

    private fillCell(cell: HTMLDivElement, col: Column, row: Row): void {
        const input = this.input as RenderInput;
        const s = input.settings;
        const hc = input.theme.highContrast;
        const f = this.fmt;
        const isGroup = row.kind === "group";
        const g = isGroup ? row.node : null;
        const a = !isGroup ? row.activity : null;

        const varianceCell = (v: number | null) => {
            text(cell, f.variance(v));
            if (v !== null && v !== 0 && !hc) {
                cell.style.color = v > 0 ? s.lateColor : s.earlyColor;
                cell.style.fontWeight = "600";
            }
        };

        switch (col.key) {
            case "id":
                text(cell, a?.activityId ?? "");
                cell.style.color = this.pal.textMuted;
                break;
            case "name": {
                const depth = isGroup ? (g as GroupNode).level : (row as { depth: number }).depth;
                cell.style.paddingLeft = `${6 + depth * 14}px`;
                if (isGroup) {
                    const caret = html("span", "pcg-caret", cell);
                    text(caret, (row as { collapsed: boolean }).collapsed ? "▸" : "▾");
                    const label = html("span", "", cell);
                    text(label, (g as GroupNode).label);
                    const count = html("span", "pcg-count-badge", cell);
                    text(count, ` (${(g as GroupNode).activityCount})`);
                } else {
                    if (a?.isMilestone) {
                        const diamond = html("span", "pcg-ms-glyph", cell);
                        text(diamond, "◆ ");
                    }
                    const label = html("span", "", cell);
                    text(label, (a as Activity).name);
                }
                cell.title = isGroup ? (g as GroupNode).label : (a as Activity).name;
                break;
            }
            case "start":
                text(cell, f.shortDate(isGroup ? (g as GroupNode).start : (a as Activity).start));
                break;
            case "finish":
                text(cell, f.shortDate(isGroup ? (g as GroupNode).finish : (a as Activity).finish));
                break;
            case "blFinish":
                text(cell, f.shortDate(isGroup ? (g as GroupNode).baselineFinish : (a as Activity).baselineFinish));
                cell.style.color = this.pal.textMuted;
                break;
            case "variance":
                varianceCell(isGroup ? (g as GroupNode).variance : (a as Activity).variance);
                break;
            case "percent":
                text(cell, f.pct(isGroup ? (g as GroupNode).percentComplete : (a as Activity).percentComplete));
                break;
            case "float":
                text(cell, a ? f.num(a.totalFloat) : "");
                break;
        }
    }

    private drawChartRow(row: Row, i: number, dim: boolean): void {
        const input = this.input as RenderInput;
        const s = input.settings;
        const scale = this.scale as TimeScale;
        const hc = input.theme.highContrast;
        const y0 = i * this.rowH;
        const h = this.rowH;
        const g = svg("g", { "class": "pcg-row-g", transform: `translate(0, ${y0})` }, this.rowLayer);
        if (dim) {
            g.setAttribute("opacity", "0.3");
        }

        if (s.rowBanding && i % 2 === 1 && !hc) {
            svg("rect", { x: 0, y: 0, width: scale.width, height: h, fill: this.pal.band }, g);
        }
        svg("rect", { "class": "pcg-hit", x: 0, y: 0, width: scale.width, height: h }, g);

        const showBl = s.showBaseline && input.model.has.baseline;
        const mainY = showBl ? h * 0.18 : h * 0.24;
        const mainH = showBl ? h * 0.44 : h * 0.52;
        const blY = h * 0.70;
        const blH = Math.max(3, h * 0.14);

        let labelRight = -1;
        let labelLeft = -1;

        if (row.kind === "group") {
            const node = row.node;
            const color = hc ? input.theme.foreground : s.summaryColor;
            if (showBl && node.baselineStart && node.baselineFinish) {
                const bx0 = scale.x(node.baselineStart);
                const bx1 = scale.x(barEnd(node.baselineFinish, s.inclusiveFinish));
                svg("rect", { x: bx0, y: blY, width: Math.max(2, bx1 - bx0), height: blH, fill: hc ? input.theme.background : s.baselineColor, stroke: hc ? input.theme.foreground : "none" }, g);
            }
            if (node.start && node.finish) {
                const x0 = scale.x(node.start);
                const x1 = Math.max(x0 + 2, scale.x(barEnd(node.finish, s.inclusiveFinish)));
                const barH = Math.max(4, mainH * 0.45);
                const top = mainY + (mainH - barH) / 2 - 1;
                const capW = Math.min(6, (x1 - x0) / 3);
                const capH = barH * 0.9;
                svg("rect", { x: x0, y: top, width: x1 - x0, height: barH, fill: color, "fill-opacity": hc ? 1 : 0.35 }, g);
                if (node.percentComplete !== null && node.percentComplete > 0) {
                    svg("rect", { x: x0, y: top, width: (x1 - x0) * node.percentComplete, height: barH, fill: color }, g);
                }
                svg("polygon", { points: `${x0},${top} ${x0 + capW},${top + barH} ${x0},${top + barH + capH}`, fill: color }, g);
                svg("polygon", { points: `${x1},${top} ${x1 - capW},${top + barH} ${x1},${top + barH + capH}`, fill: color }, g);
                labelRight = x1;
                labelLeft = x0;
            }
            g.addEventListener("click", (e: MouseEvent) => {
                e.stopPropagation();
                this.events.groupSelect(node, e.ctrlKey || e.metaKey);
            });
        } else {
            const a = row.activity;
            const color = this.barColorFor(a);
            const cy = mainY + mainH / 2;

            // Baseline first so the current bar sits on top.
            if (showBl && (a.baselineStart || a.baselineFinish)) {
                const blColor = hc ? input.theme.foreground : s.baselineColor;
                if (a.isMilestone || !a.baselineStart || !a.baselineFinish) {
                    const d = (a.baselineFinish ?? a.baselineStart) as Date;
                    const cx = this.milestoneX(d);
                    const r = Math.max(3, blH * 0.9);
                    svg("polygon", { points: diamond(cx, blY + blH / 2, r), fill: hc ? input.theme.background : "none", stroke: blColor, "stroke-width": 1.5 }, g);
                } else {
                    const bx0 = scale.x(a.baselineStart);
                    const bx1 = scale.x(barEnd(a.baselineFinish, s.inclusiveFinish));
                    svg("rect", { x: bx0, y: blY, width: Math.max(2, bx1 - bx0), height: blH, fill: hc ? input.theme.background : blColor, stroke: hc ? blColor : "none" }, g);
                }
            }

            if (a.isMilestone && (a.finish || a.start)) {
                const d = (a.finish ?? a.start) as Date;
                const cx = this.milestoneX(d);
                const r = Math.max(4, h * 0.27);
                const msColor = hc ? input.theme.foreground : (s.highlightCritical && a.isCritical ? s.criticalColor : s.milestoneColor);
                svg("polygon", { points: diamond(cx, cy, r), fill: msColor, stroke: hc ? input.theme.foreground : "none" }, g);
                labelRight = cx + r;
                labelLeft = cx - r;
            } else if (a.start && a.finish) {
                const x0 = scale.x(a.start);
                const x1 = Math.max(x0 + 2, scale.x(barEnd(a.finish, s.inclusiveFinish)));
                const w = x1 - x0;
                const critical = a.isCritical && s.highlightCritical;
                svg("rect", {
                    x: x0, y: mainY, width: w, height: mainH, rx: Math.min(2, mainH / 4),
                    fill: hc ? input.theme.background : color, "fill-opacity": hc ? 1 : 0.38,
                    stroke: hc ? input.theme.foreground : "none", "stroke-width": hc && critical ? 2.5 : 1
                }, g);
                if (a.percentComplete !== null && a.percentComplete > 0) {
                    svg("rect", {
                        x: x0, y: mainY, width: w * a.percentComplete, height: mainH, rx: Math.min(2, mainH / 4),
                        fill: color
                    }, g);
                }
                labelRight = x1;
                labelLeft = x0;
            }

            g.addEventListener("click", (e: MouseEvent) => {
                e.stopPropagation();
                this.events.activityClick(a, e.ctrlKey || e.metaKey);
            });
        }

        if (labelRight >= 0) {
            this.drawBarLabel(g, row, labelLeft, labelRight, mainY + mainH / 2);
        }
        this.bindHover(g, row);
    }

    private milestoneX(d: Date): number {
        const scale = this.scale as TimeScale;
        const s = (this.input as RenderInput).settings;
        // A date-only milestone sits in the middle of its day so it lines up with day columns.
        return s.inclusiveFinish && isMidnight(d) ? scale.x(d) + scale.pxPerDay / 2 : scale.x(d);
    }

    private drawBarLabel(g: SVGGElement, row: Row, left: number, right: number, cy: number): void {
        const input = this.input as RenderInput;
        const s = input.settings;
        const hc = input.theme.highContrast;
        let value = "";
        let color = this.pal.textMuted;
        const node = row.kind === "group" ? row.node : null;
        const a = row.kind === "activity" ? row.activity : null;
        switch (s.barLabel) {
            case "percent": {
                const p = node ? node.percentComplete : (a as Activity).percentComplete;
                value = this.fmt.pct(p);
                break;
            }
            case "variance": {
                const v = node ? node.variance : (a as Activity).variance;
                value = this.fmt.variance(v);
                if (v !== null && v !== 0 && !hc) {
                    color = v > 0 ? s.lateColor : s.earlyColor;
                }
                break;
            }
            case "name":
                value = node ? node.label : (a as Activity).name;
                break;
            default:
                return;
        }
        if (!value) {
            return;
        }
        const scale = this.scale as TimeScale;
        const estW = value.length * this.fontPx * 0.58;
        const fitsRight = right + 4 + estW <= scale.width;
        const t = svg("text", {
            x: fitsRight ? right + 4 : left - 4,
            y: cy + this.fontPx * 0.35,
            "text-anchor": fitsRight ? "start" : "end",
            fill: hc ? input.theme.foreground : color,
            "font-size": Math.max(8, this.fontPx - 1),
            "font-weight": node ? 600 : 400,
            "pointer-events": "none"
        }, g);
        text(t, value);
    }

    private bindHover(el: Element, row: Row): void {
        el.addEventListener("mousemove", (e: Event) => this.events.hover(row, e as MouseEvent));
        el.addEventListener("mouseleave", (e: Event) => this.events.hover(null, e as MouseEvent));
        el.addEventListener("contextmenu", (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
            this.events.contextMenu(row.kind === "activity" ? row.activity : null, e as MouseEvent);
        });
    }

    get element(): HTMLElement {
        return this.root;
    }
}

function place(el: HTMLElement, left: number, top: number, width: number, height: number): void {
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${Math.max(0, width)}px`;
    el.style.height = `${Math.max(0, height)}px`;
}

function diamond(cx: number, cy: number, r: number): string {
    return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}
