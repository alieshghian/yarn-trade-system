// Shared entry focus controller from Exora Client/src/shared/entryFocus.ts.
const fields = 'input,select,textarea,[contenteditable="true"],button[data-enter-control]';
const overlays = 'dialog[open],[role="dialog"][aria-modal="true"],:popover-open';
const hidden = '[hidden],[inert],[aria-hidden="true"],[data-layout-editing]';
const scopeSelector = '[data-record-mode="entry"],[data-field-presentation="entry"],[data-entry-active="true"],.person-form-grid.editing';
/** Recover entry focus after a render, overlay, or tab transition. */
export function installEntryFocus(root = document) {
    const view = root.defaultView;
    if (!view)
        return () => { };
    const abort = new AbortController();
    const snapshots = new WeakMap();
    const namedSnapshots = new Map();
    let recentScope = null;
    let previousOverlay;
    let frame = 0;
    let requested = false;
    const visible = (node) => node.isConnected && !node.closest(hidden) && node.getClientRects().length > 0 &&
        view.getComputedStyle(node).visibility === 'visible';
    const editable = (node) => node instanceof HTMLElement && node.matches(fields) &&
        !node.matches(':disabled,[readonly],[aria-disabled=true],[type=hidden],[type=button]:not([data-enter-control]),[type=submit],[type=reset]') &&
        node.tabIndex >= 0 && visible(node);
    const topOverlay = () => Array.from(root.querySelectorAll(overlays)).filter(visible).at(-1);
    const keyFor = (field) => {
        const layout = field.closest('[data-layout-id],[data-field-id]');
        return [
            field.getAttribute('name') || field.dataset.field || layout?.getAttribute('data-layout-id') ||
                layout?.getAttribute('data-field-id') || field.id || field.getAttribute('aria-label') || '',
            field.tagName, field.getAttribute('type'), field.classList.contains('system-date-segment') ? field.getAttribute('aria-label') : ''
        ].join('|');
    };
    const scopeKey = (scope) => scope.getAttribute('data-entry-focus-key');
    const controls = (scope) => Array.from(scope.querySelectorAll(fields)).filter(editable);
    const scopeOf = (field, overlay) => {
        const scope = field.closest(scopeSelector);
        if (!overlay || (scope && overlay.contains(scope)))
            return scope;
        const modalForm = field.closest('form');
        return modalForm && overlay.contains(modalForm) ? modalForm : null;
    };
    const remember = (field, scope) => {
        const key = keyFor(field);
        const occurrence = controls(scope).filter(item => keyFor(item) === key).indexOf(field);
        const selectable = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
        const selection = selectable && field.selectionStart !== null && field.selectionEnd !== null
            ? [field.selectionStart, field.selectionEnd] : null;
        const snapshot = { field, key, occurrence, selection };
        snapshots.set(scope, snapshot);
        const name = scopeKey(scope);
        if (name)
            namedSnapshots.set(name, snapshot);
        recentScope = scope;
    };
    function recover(force) {
        if (root.visibilityState === 'hidden')
            return;
        const hostFrame = view?.frameElement;
        if (hostFrame && !hostFrame.getClientRects().length)
            return;
        const overlay = topOverlay();
        const closedOverlay = previousOverlay && previousOverlay !== overlay && !visible(previousOverlay);
        previousOverlay = overlay;
        const active = root.activeElement;
        const blank = !active || active === root.body || active === root.documentElement ||
            !visible(active) || active.matches(scopeSelector + ',:disabled');
        if (!blank && !force && !closedOverlay)
            return;
        if (editable(active)) {
            const activeScope = scopeOf(active, overlay);
            if (activeScope && (!overlay || overlay.contains(active))) {
                remember(active, activeScope);
                return;
            }
        }
        const available = Array.from(root.querySelectorAll(scopeSelector)).filter(scope => visible(scope) && (!overlay || overlay.contains(scope)));
        if (!available.length && overlay)
            available.push(...Array.from(overlay.querySelectorAll('form')).filter(visible));
        const scope = available.find(item => item === recentScope) ?? available.reverse().find(item => controls(item).length > 0);
        if (!scope)
            return;
        const candidates = controls(scope);
        const name = scopeKey(scope);
        const saved = snapshots.get(scope) ?? (name ? namedSnapshots.get(name) : undefined);
        const field = (saved && (candidates.includes(saved.field) ? saved.field :
            candidates.filter(item => keyFor(item) === saved.key)[saved.occurrence])) ?? candidates[0];
        if (!field)
            return;
        field.focus({ preventScroll: true });
        if (saved?.selection && keyFor(field) === saved.key && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
            field.selectionStart !== null)
            field.setSelectionRange(...saved.selection);
    }
    function queue(force = false) {
        requested ||= force;
        if (frame || !view)
            return;
        frame = view.requestAnimationFrame(() => {
            frame = 0;
            const restore = requested;
            requested = false;
            recover(restore);
        });
    }
    function onFocus(event) {
        const overlay = topOverlay();
        if (overlay)
            previousOverlay = overlay;
        const field = event.target;
        if (!(field instanceof HTMLElement) || !editable(field) || (overlay && !overlay.contains(field)))
            return;
        const scope = scopeOf(field, overlay);
        if (scope)
            remember(field, scope);
    }
    const config = { signal: abort.signal, capture: true };
    root.addEventListener('focusin', onFocus, config);
    root.addEventListener('focusout', event => {
        const field = event.target;
        if (field instanceof HTMLElement && editable(field)) {
            const scope = scopeOf(field, previousOverlay);
            if (scope && (!previousOverlay || previousOverlay.contains(field)))
                remember(field, scope);
        }
        queue();
    }, config);
    for (const event of ['click', 'toggle', 'close', 'visibilitychange'])
        root.addEventListener(event, () => queue(), config);
    root.addEventListener('entry-focus:restore', () => queue(true), config);
    view.addEventListener('focus', () => queue(), { signal: abort.signal });
    view.addEventListener('pageshow', () => queue(), { signal: abort.signal });
    const observer = new MutationObserver(changes => {
        let activated = false;
        for (const change of changes) {
            const node = change.target;
            if (!(node instanceof HTMLElement))
                continue;
            if (change.type === 'attributes' && change.attributeName?.startsWith('data-') && !node.matches(scopeSelector) &&
                ['data-record-mode', 'data-entry-active', 'data-field-presentation'].includes(change.attributeName)) {
                snapshots.delete(node);
                const name = scopeKey(node);
                if (name)
                    namedSnapshots.delete(name);
            }
            if (change.attributeName === 'aria-hidden' && node.hasAttribute('data-entry-workspace-tab') &&
                node.getAttribute('aria-hidden') === 'false')
                activated = true;
            if (change.attributeName && ['data-record-mode', 'data-entry-active', 'data-field-presentation'].includes(change.attributeName) &&
                node.matches(scopeSelector) && visible(node))
                activated = true;
        }
        queue(activated);
    });
    observer.observe(root.body, {
        subtree: true, childList: true, attributes: true,
        attributeFilter: ['open', 'hidden', 'inert', 'aria-hidden', 'disabled', 'data-record-mode', 'data-entry-active', 'data-field-presentation', 'data-layout-editing']
    });
    queue();
    return () => {
        abort.abort();
        observer.disconnect();
        if (frame)
            view.cancelAnimationFrame(frame);
    };
}
