"use strict";

import powerbi from "powerbi-visuals-api";

import IVisualLicenseManager = powerbi.extensibility.IVisualLicenseManager;
import LicenseInfoResult = powerbi.extensibility.visual.LicenseInfoResult;

/**
 * Licence behaviour. Change these before packaging, not at runtime.
 *
 * enforce                      – false = every user gets the full visual (use for your own DEV build only).
 * unlicensedActivityLimit      – users without an active plan see this many activities plus Microsoft's
 *                                licence notification. Set to 0 to block the whole visual instead.
 * allowUnsupportedEnvironments – Publish-to-web, Report Server, embedded (PaaS) and REST exports can't check
 *                                licences at all. true = render normally there; false = show Microsoft's
 *                                "unsupported environment" overlay.
 */
export const LICENCE_CONFIG = {
    enforce: true,
    unlicensedActivityLimit: 15,
    allowUnsupportedEnvironments: true
};

export type LicenceState = "pending" | "licensed" | "unlicensed" | "unavailable" | "unsupported";

/**
 * Wraps the Power BI Licensing API (API 4.7+). Any Active or Warning (grace period) plan the user holds
 * for this visual counts as licensed — including Microsoft's one-month free trial, which is a plan state.
 * The plans array only ever contains plans for this visual, so no plan ID needs hard-coding unless you
 * later add tiers.
 */
export class LicenceGate {
    private state: LicenceState = "pending";
    private notified = false;
    private bannerShown = false;

    constructor(private readonly manager: IVisualLicenseManager | undefined, private readonly onResolved: () => void) {
        if (!LICENCE_CONFIG.enforce) {
            this.state = "licensed";
            return;
        }
        if (!manager || typeof manager.getAvailableServicePlans !== "function") {
            this.state = "unavailable";
            return;
        }
        manager.getAvailableServicePlans()
            .then((result: LicenseInfoResult) => {
                this.state = LicenceGate.evaluate(result);
                this.onResolved();
            })
            .catch(() => {
                // Fail open: an outage or offline Desktop session shouldn't break a paying customer's report.
                this.state = "unavailable";
                this.onResolved();
            });
    }

    static evaluate(result: LicenseInfoResult | undefined): LicenceState {
        if (!result) {
            return "unavailable";
        }
        if (result.isLicenseUnsupportedEnv) {
            return "unsupported";
        }
        if (!result.isLicenseInfoAvailable) {
            return "unavailable";
        }
        const valid = (result.plans ?? []).filter(p =>
            p.state === powerbi.ServicePlanState.Active || p.state === powerbi.ServicePlanState.Warning);
        return valid.length > 0 ? "licensed" : "unlicensed";
    }

    get current(): LicenceState {
        return this.state;
    }

    /** Max activities to draw: 0 = unlimited, -1 = draw nothing (blocked). */
    activityLimit(): number {
        switch (this.state) {
            case "unlicensed":
                return LICENCE_CONFIG.unlicensedActivityLimit > 0 ? LICENCE_CONFIG.unlicensedActivityLimit : -1;
            case "unsupported":
                return LICENCE_CONFIG.allowUnsupportedEnvironments ? 0 : -1;
            default:
                return 0;
        }
    }

    /** Shows Microsoft's built-in licence UI where needed. Safe to call on every update. */
    notify(hiddenActivities: number): void {
        if (!this.manager) {
            return;
        }
        if (this.state === "unlicensed") {
            const blocked = LICENCE_CONFIG.unlicensedActivityLimit <= 0;
            if (!this.notified) {
                this.manager.notifyLicenseRequired(blocked
                    ? powerbi.LicenseNotificationType.VisualIsBlocked
                    : powerbi.LicenseNotificationType.General)
                    .then(shown => { this.notified = shown; })
                    .catch(() => undefined);
            }
            // The banner lasts 10 seconds; show it once per session rather than on every resize.
            if (!blocked && hiddenActivities > 0 && !this.bannerShown) {
                this.manager.notifyFeatureBlocked(
                    `Project Controls Gantt shows up to ${LICENCE_CONFIG.unlicensedActivityLimit} activities without a licence. ` +
                    `${hiddenActivities} more are hidden. Start the free trial or buy a licence from AppSource to see the full schedule.`
                )
                    .then(shown => { this.bannerShown = shown; })
                    .catch(() => undefined);
            }
        } else if (this.state === "unsupported" && !LICENCE_CONFIG.allowUnsupportedEnvironments && !this.notified) {
            this.manager.notifyLicenseRequired(powerbi.LicenseNotificationType.UnsupportedEnv)
                .then(shown => { this.notified = shown; })
                .catch(() => undefined);
        }
    }
}
