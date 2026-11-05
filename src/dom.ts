"use strict";

/**
 * Small DOM helpers. All text goes through textContent — never innerHTML —
 * so data from the report can't inject markup (a certification requirement).
 */

const SVG_NS = "http://www.w3.org/2000/svg";

export type Attrs = Record<string, string | number | null | undefined>;

function applyAttrs(el: Element, attrs?: Attrs): void {
    if (!attrs) {
        return;
    }
    for (const key of Object.keys(attrs)) {
        const value = attrs[key];
        if (value !== null && value !== undefined) {
            el.setAttribute(key, String(value));
        }
    }
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs?: Attrs, parent?: Element): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    applyAttrs(el, attrs);
    if (parent) {
        parent.appendChild(el);
    }
    return el;
}

export function html<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, parent?: Element): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (className) {
        el.className = className;
    }
    if (parent) {
        parent.appendChild(el);
    }
    return el;
}

export function text(el: Element, value: string): Element {
    el.textContent = value;
    return el;
}

export function clear(el: Element): void {
    while (el.firstChild) {
        el.removeChild(el.firstChild);
    }
}
