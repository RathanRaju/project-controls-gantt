/*
 *  Project Controls Gantt — a Power BI visual for schedule reporting.
 *  Baseline vs forecast, finish variance, critical path, data date and WBS roll-ups.
 */
"use strict";

import powerbi from "powerbi-visuals-api";
import { FormattingSettingsService } from "powerbi-visuals-utils-formattingmodel";
import "./../style/visual.less";

import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import IVisual = powerbi.extensibility.visual.IVisual;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;
import IVisualEventService = powerbi.extensibility.IVisualEventService;
import ISelectionManager = powerbi.extensibility.ISelectionManager;
import ISelectionId = powerbi.visuals.ISelectionId;

import { GanttSettingsModel, ResolvedSettings, adaptToTheme, resolveSettings } from "./settings";
import { Activity, GroupNode, Row, ScheduleModel, activitiesUnder, allGroupKeys, flattenRows, parseSchedule } from "./dataModel";
import { GanttRenderer, Theme } from "./gantt";
import { Formatter, activityTooltip, groupTooltip } from "./format";
import { LicenceGate } from "./licensing";

export class Visual implements IVisual {
    private readonly host: IVisualHost;
    private readonly element: HTMLElement;
    private readonly events: IVisualEventService;
    private readonly selectionManager: ISelectionManager;
    private readonly formattingSettingsService = new FormattingSettingsService();
    private formattingSettings = new GanttSettingsModel();
    private readonly renderer: GanttRenderer;
    private readonly licence: LicenceGate;

    private lastOptions: VisualUpdateOptions | null = null;
    private settings: ResolvedSettings | null = null;
    private model: ScheduleModel | null = null;
    private rows: Row[] = [];
    private collapsed = new Set<string>();
    private seenGroups = new Set<string>();
    private lastStartCollapsed: boolean | null = null;
    private selectedKeys = new Set<string>();
    private hoverRow: Row | null = null;

    constructor(options: VisualConstructorOptions) {
        this.host = options.host;
        this.element = options.element;
        this.events = options.host.eventService;
        this.selectionManager = options.host.createSelectionManager();
        this.selectionManager.registerOnSelectCallback((ids: powerbi.extensibility.ISelectionId[]) => {
            this.syncSelection(ids);
            this.draw();
        });

        this.renderer = new GanttRenderer(this.element, {
            activityClick: (a, multi) => this.selectActivities([a], multi),
            groupSelect: (g, multi) => this.selectActivities(activitiesUnder(g), multi),
            groupToggle: g => this.toggleGroup(g),
            backgroundClick: () => {
                if (!this.interactionsAllowed()) {
                    return;
                }
                this.selectionManager.clear().then(() => {
                    this.selectedKeys.clear();
                    this.draw();
                }).catch(() => undefined);
            },
            contextMenu: (a, e) => {
                if (!this.interactionsAllowed()) {
                    return;
                }
                const id = a ? a.selectionId : ({} as ISelectionId);
                this.selectionManager.showContextMenu(id, { x: e.clientX, y: e.clientY }).catch(() => undefined);
            },
            hover: (row, e) => this.onHover(row, e)
        });

        this.licence = new LicenceGate(options.host.licenseManager, () => {
            if (this.lastOptions) {
                this.update(this.lastOptions);
            }
        });
    }

    public update(options: VisualUpdateOptions): void {
        this.events.renderingStarted(options);
        try {
            this.lastOptions = options;
            const dataView = options.dataViews && options.dataViews[0];
            this.formattingSettings = this.formattingSettingsService.populateFormattingSettingsModel(GanttSettingsModel, dataView);
            const s = resolveSettings(this.formattingSettings);
            this.settings = s;

            const limit = this.licence.activityLimit();
            if (limit < 0) {
                this.model = null;
                this.renderer.hide();
                this.licence.notify(0);
                this.events.renderingFinished(options);
                return;
            }

            const model = parseSchedule(dataView, this.host, {
                floatThreshold: s.floatThreshold,
                sortBy: s.sortBy,
                maxActivities: limit
            });

            if (!model || (!model.has.start && !model.has.finish)) {
                this.model = null;
                this.renderer.showMessage("Project Controls Gantt", [
                    "Add Activity name plus Start and Finish dates to draw the schedule.",
                    "Optional: WBS levels, Activity ID, Baseline start/finish, % complete, Total float, Data date.",
                    "Tip: set date fields to 'Earliest' in the field well."
                ]);
                this.events.renderingFinished(options);
                return;
            }
            if (model.activities.length === 0) {
                this.model = null;
                this.renderer.showMessage("No activities", ["Nothing to show for the current filters."]);
                this.events.renderingFinished(options);
                return;
            }

            this.updateCollapsedState(model, s);
            this.model = model;
            this.syncSelection(this.selectionManager.getSelectionIds());
            this.draw();
            this.licence.notify(model.totalActivities - model.shownActivities);
            this.events.renderingFinished(options);
        } catch (err) {
            this.events.renderingFailed(options, err instanceof Error ? err.message : String(err));
        }
    }

    public getFormattingModel(): powerbi.visuals.FormattingModel {
        return this.formattingSettingsService.buildFormattingModel(this.formattingSettings);
    }

    // ------------------------------------------------------------------

    private draw(): void {
        const options = this.lastOptions;
        const model = this.model;
        const s = this.settings;
        if (!options || !model || !s) {
            return;
        }
        this.rows = flattenRows(model, s.showSummary, this.collapsed, s.sortBy);
        const theme = this.theme();
        this.renderer.render({
            model,
            rows: this.rows,
            settings: adaptToTheme(s, theme.foreground),
            width: options.viewport.width,
            height: options.viewport.height,
            locale: this.host.locale || "en-GB",
            theme,
            selectedKeys: this.selectedKeys,
            paletteColor: (key: string) => this.host.colorPalette.getColor(key).value,
            hiddenActivities: model.totalActivities - model.shownActivities
        });
    }

    private theme(): Theme {
        const p = this.host.colorPalette;
        const fg = (p && p.foreground && p.foreground.value) || "#252423";
        return {
            highContrast: !!(p && p.isHighContrast),
            foreground: fg,
            background: (p && p.background && p.background.value) || "#FFFFFF",
            selected: (p && p.foregroundSelected && p.foregroundSelected.value) || fg
        };
    }

    private updateCollapsedState(model: ScheduleModel, s: ResolvedSettings): void {
        const keys = allGroupKeys(model);
        if (this.lastStartCollapsed !== s.startCollapsed) {
            this.collapsed = new Set(s.startCollapsed ? keys : []);
            this.seenGroups = new Set(keys);
            this.lastStartCollapsed = s.startCollapsed;
            return;
        }
        // Groups that appear later (e.g. after a filter change) follow the "start collapsed" setting.
        for (const key of keys) {
            if (!this.seenGroups.has(key)) {
                this.seenGroups.add(key);
                if (s.startCollapsed) {
                    this.collapsed.add(key);
                }
            }
        }
    }

    private toggleGroup(g: GroupNode): void {
        if (this.collapsed.has(g.key)) {
            this.collapsed.delete(g.key);
        } else {
            this.collapsed.add(g.key);
        }
        this.draw();
    }

    /** False on dashboard tiles and other read-only hosts. */
    private interactionsAllowed(): boolean {
        const caps = this.host.hostCapabilities;
        return !caps || caps.allowInteractions !== false;
    }

    private selectActivities(activities: Activity[], multi: boolean): void {
        if (!activities.length || !this.interactionsAllowed()) {
            return;
        }
        const ids = activities.map(a => a.selectionId);
        this.selectionManager.select(ids.length === 1 ? ids[0] : ids, multi)
            .then((selected: powerbi.extensibility.ISelectionId[]) => {
                this.syncSelection(selected);
                this.draw();
            })
            .catch(() => undefined);
    }

    private syncSelection(ids: powerbi.extensibility.ISelectionId[]): void {
        this.selectedKeys = new Set(
            (ids || []).map(id => {
                const sid = id as ISelectionId;
                return typeof sid.getKey === "function" ? sid.getKey() : "";
            }).filter(k => k !== "")
        );
    }

    private onHover(row: Row | null, e: MouseEvent): void {
        const service = this.host.tooltipService;
        if (!service || !service.enabled()) {
            return;
        }
        if (!row) {
            this.hoverRow = null;
            service.hide({ isTouchEvent: false, immediately: false });
            return;
        }
        const rect = this.element.getBoundingClientRect();
        const coordinates = [e.clientX - rect.left, e.clientY - rect.top];
        const fmt = new Formatter(this.host.locale || "en-GB");
        const model = this.model as ScheduleModel;
        const dataItems = row.kind === "activity"
            ? activityTooltip(row.activity, fmt, model.wbsNames)
            : groupTooltip(row.node, fmt);
        const identities = row.kind === "activity" ? [row.activity.selectionId] : [];
        if (this.hoverRow !== row) {
            this.hoverRow = row;
            service.show({ coordinates, isTouchEvent: false, dataItems, identities });
        } else {
            service.move({ coordinates, isTouchEvent: false, dataItems, identities });
        }
    }
}
