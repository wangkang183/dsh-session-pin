/* Session pinning — client half.
 *
 * Adds two popup-free surfaces over DSH's native pin state:
 *   - a pin toggle in the active conversation header;
 *   - an inline "Pinned sessions" area at the top of the workspace browsing
 *     region, aggregating pinned sessions from every workspace.
 * Workspace rows keep DSH's own inline pin action. All paths share
 * ctx.uiWorkspace.pinSession / unpinSession, so the native pinned partition,
 * pin marks, and persisted pin set update immediately.
 */
window.__ModuleLoader__.load({
  id: '@local/session-pin',
  factory(require) {
    'use strict';

    const React = require('react');
    const h = React.createElement;
    const { useEffect, useLayoutEffect, useMemo, useRef, useState } = React;

    let createPortal = null;
    try {
      const reactDom = require('react-dom');
      if (reactDom && typeof reactDom.createPortal === 'function') createPortal = reactDom.createPortal;
    } catch (error) {
      console.warn('[session-pin] react-dom portal unavailable', error);
    }

    const NS = 'sessionPin';

    const EN = {
      headerPin: 'Pin this session',
      headerUnpin: 'Unpin this session',
      untitled: 'Untitled session',
      pinnedPrefix: 'Pinned “{title}”',
      unpinnedPrefix: 'Unpinned “{title}”',
      pinFailPrefix: 'Could not pin “{title}”: {message}',
      unpinFailPrefix: 'Could not unpin “{title}”: {message}',
      tryAgain: 'Please try again.',
      unavailable: 'The workspace pin service is unavailable in this version of DSH.',
      dismiss: 'Dismiss notification',
      pinnedArea: 'Pinned sessions',
      pinnedEmpty: 'Pin a session from any workspace with its row pin.',
      pinnedCollapse: 'Collapse pinned sessions',
      pinnedExpand: 'Expand pinned sessions',
      pinnedOpen: 'Open pinned session',
      pinnedUnpin: 'Unpin pinned session',
      pinnedUntitledWorkspace: 'Ungrouped',
    };

    const ZH = {
      headerPin: '置顶当前会话',
      headerUnpin: '取消置顶当前会话',
      untitled: '未命名会话',
      pinnedPrefix: '已置顶「{title}」',
      unpinnedPrefix: '已取消置顶「{title}」',
      pinFailPrefix: '置顶「{title}」失败：{message}',
      unpinFailPrefix: '取消置顶「{title}」失败：{message}',
      tryAgain: '请稍后重试。',
      unavailable: '此版本的 DSH 没有提供工作区置顶服务。',
      dismiss: '关闭提示',
      pinnedArea: '置顶会话',
      pinnedEmpty: '在任意工作区的会话行尾点图钉，就会汇总到这里。',
      pinnedCollapse: '收起置顶会话',
      pinnedExpand: '展开置顶会话',
      pinnedOpen: '打开置顶会话',
      pinnedUnpin: '取消置顶',
      pinnedUntitledWorkspace: '未分组',
    };

    const EMPTY_ARRAY = Object.freeze([]);
    const EMPTY_SESSIONS = Object.freeze({ byId: {}, ids: [] });

    const CSS = `
      .dsp-header-btn {
        position: relative;
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease, transform 120ms ease;
      }
      .dsp-header-btn:hover {
        background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent));
        color: var(--dsw-alias-label-primary);
      }
      .dsp-header-btn.is-pinned {
        color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent);
      }
      .dsp-header-btn.is-pinned:hover {
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 17%, transparent);
      }
      .dsp-header-btn:active { transform: scale(.94); }
      .dsp-header-btn:disabled { cursor: default; opacity: .7; }
      .dsp-header-btn:focus-visible {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
        outline-offset: 2px;
      }

      .dsp-busy-dot {
        position: absolute;
        right: 3px;
        bottom: 3px;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: currentColor;
        animation: dsp-pin-pulse 650ms ease-in-out infinite alternate;
      }

      /* Workspace browser wrapper: lets the pinned area mount inline, directly
         under the workspace toolbar, without replacing the host browser. */
      .dsp-workspaces-host {
        height: 100%;
        min-height: 0;
        min-width: 0;
        display: flex;
        flex-direction: column;
      }
      .dsp-workspaces-host > * {
        min-width: 0;
      }
      .dsp-workspaces-host > .bw-root {
        flex: 1 1 auto;
        min-height: 0;
        height: auto;
      }
      .dsp-pinned-host {
        flex: none;
        min-width: 0;
      }
      .dsp-pinned-zone {
        box-sizing: border-box;
        min-width: 0;
        margin: 0 6px 4px;
        padding: 0 0 6px;
        border-bottom: 1px solid var(--dsw-alias-border-l1);
      }
      .dsp-pinned-head {
        display: flex;
        align-items: center;
        min-width: 0;
      }
      .dsp-pinned-toggle {
        flex: 1;
        min-width: 0;
        height: 26px;
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 0 4px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        font: inherit;
        font-size: 12px;
        line-height: 18px;
        font-weight: 500;
        text-align: left;
        cursor: pointer;
      }
      .dsp-pinned-toggle:hover {
        background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent));
        color: var(--dsw-alias-label-primary);
      }
      .dsp-pinned-toggle[aria-disabled='true'] { cursor: default; }
      .dsp-pinned-toggle[aria-disabled='true']:hover { background: transparent; color: var(--dsw-alias-label-secondary); }
      .dsp-pinned-chevron {
        flex: none;
        display: inline-flex;
        color: var(--dsw-alias-label-secondary);
        transition: transform 120ms ease;
      }
      .dsp-pinned-chevron.is-collapsed { transform: rotate(-90deg); }
      .dsp-pinned-label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dsp-pinned-count {
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 17px;
        height: 17px;
        padding: 0 5px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
        color: var(--dsw-alias-brand-primary);
        font-size: 10.5px;
        line-height: 17px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .dsp-pinned-empty {
        margin: 1px 4px 1px 9px;
        font-size: 11.5px;
        line-height: 17px;
        color: var(--dsw-alias-label-secondary);
      }
      .dsp-pinned-list {
        display: flex;
        flex-direction: column;
        gap: 1px;
        max-height: 160px;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding-top: 2px;
        scrollbar-width: thin;
        scrollbar-color: var(--dsw-alias-border-l2) transparent;
      }
      .dsp-pin-row {
        display: flex;
        align-items: center;
        gap: 3px;
        min-width: 0;
        padding: 3px 3px 3px 6px;
        border-radius: 8px;
        transition: background-color 120ms ease;
      }
      .dsp-pin-row:hover {
        background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent));
      }
      .dsp-pin-open {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 1px 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }
      .dsp-pin-glyph {
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--dsw-alias-brand-primary);
      }
      .dsp-pin-text {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .dsp-pin-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 13px;
        line-height: 18px;
        color: var(--dsw-alias-label-primary);
      }
      .dsp-pin-workspace {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
        line-height: 15px;
        color: var(--dsw-alias-label-secondary);
      }
      .dsp-pin-unpin {
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease;
      }
      .dsp-pin-unpin:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
        color: var(--dsw-alias-state-error-primary);
      }
      .dsp-pin-unpin:disabled { cursor: default; opacity: .45; }
      .dsp-pinned-toggle:focus-visible,
      .dsp-pin-open:focus-visible,
      .dsp-pin-unpin:focus-visible {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
        outline-offset: -2px;
      }

      .dsp-toast {
        pointer-events: auto;
        position: fixed;
        top: 40px;
        left: 50%;
        z-index: 1100;
        display: flex;
        align-items: center;
        gap: 8px;
        width: max-content;
        max-width: min(600px, calc(100vw - 48px));
        padding: 11px 15px;
        border-radius: var(--dsw-radius-lg, 12px);
        background: var(--dsw-alias-toast-bg);
        color: var(--dsw-alias-toast-label);
        box-shadow: var(--dsw-shadow-lv3);
        font-size: 13px;
        line-height: 20px;
        transform: translateX(-50%);
        animation: dsp-toast-in 160ms ease-out;
      }
      .dsp-toast-icon {
        flex: none;
        display: inline-flex;
        color: var(--dsw-alias-toast-label);
      }
      .dsp-toast.is-success .dsp-toast-icon { color: var(--dsw-alias-state-success-primary); }
      .dsp-toast.is-error .dsp-toast-icon { color: var(--dsw-alias-state-error-primary); }
      .dsp-toast-text { min-width: 0; }
      .dsp-toast-close {
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        margin: -2px -5px -2px 2px;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--dsw-alias-toast-label);
        cursor: pointer;
        opacity: .78;
        transition: background-color 120ms ease, opacity 120ms ease;
      }
      .dsp-toast-close:hover {
        background: color-mix(in srgb, var(--dsw-alias-toast-label) 14%, transparent);
        opacity: 1;
      }
      .dsp-toast-close:focus-visible {
        outline: 2px solid var(--dsw-alias-toast-label);
        outline-offset: 1px;
        opacity: 1;
      }
      .dsp-sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }

      @keyframes dsp-toast-in {
        from { opacity: 0; transform: translate(-50%, -6px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
      @keyframes dsp-pin-pulse { from { opacity: .25; } to { opacity: 1; } }

      @media (prefers-reduced-motion: reduce) {
        .dsp-toast, .dsp-busy-dot { animation: none; }
        .dsp-header-btn, .dsp-pinned-chevron, .dsp-pin-row, .dsp-pin-unpin { transition: none; }
      }
    `;

    /* ------------------------------------------------------------------ icons */

    function IconPin({ filled = false, size = 16 }) {
      const d = 'M8.8 3.5h6.4l.6 5.1 3.2 3.1v1.8h-5.4V21h-1.2v-7.5H4.9v-1.8l3.2-3.1.7-5.1Z';
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: filled ? 'currentColor' : 'none',
          stroke: filled ? 'none' : 'currentColor',
          strokeWidth: filled ? undefined : 1.7,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { d }),
      );
    }

    function IconCheck({ size = 15 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { d: 'M3.1 8.3 6.2 11.3 12.9 4.6' }),
      );
    }

    function IconAlert({ size = 15 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M8 4.9v3.6' }),
        h('circle', { cx: 8, cy: 10.8, r: .65, fill: 'currentColor', stroke: 'none' }),
      );
    }

    function IconClose({ size = 12 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { d: 'M3.8 3.8 12.2 12.2M12.2 3.8 3.8 12.2' }),
      );
    }

    function IconChevron({ size = 12, collapsed = false }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { d: collapsed ? 'M6 4l4 4-4 4' : 'M4 6l4 4 4-4' }),
      );
    }

    function IconPinOff({ size = 14 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { d: 'M8.8 3.5h6.4l.6 5.1 3.2 3.1v1.8h-5.4V21h-1.2v-7.5H4.9v-1.8l3.2-3.1.7-5.1Z' }),
        h('path', { d: 'M4.2 4.2 19.8 19.8' }),
      );
    }

    function StyleTag() {
      return h('style', { dangerouslySetInnerHTML: { __html: CSS } });
    }

    /* --------------------------------------------------------------- utilities */

    function message(t, key, params) {
      let text = String(t(key));
      if (params) {
        for (const name of Object.keys(params)) {
          text = text.split('{' + name + '}').join(String(params[name]));
        }
      }
      return text;
    }

    function errorReason(error) {
      if (error && typeof error.message === 'string' && error.message.trim() !== '') return error.message.trim();
      if (typeof error === 'string' && error.trim() !== '') return error.trim();
      return '';
    }

    function summaryTitle(summary, t) {
      if (!summary) return message(t, 'untitled', {});
      const title = summary.title === undefined || summary.title === null ? '' : String(summary.title).trim();
      return title === '' ? message(t, 'untitled', {}) : title;
    }

    function pathBase(path) {
      const parts = String(path || '').split(/[\\/]+/).filter(Boolean);
      return parts.length > 0 ? parts[parts.length - 1] : '';
    }

    function workspaceLabel(workspace, t) {
      const stored = workspace && workspace.title ? String(workspace.title).trim() : '';
      if (stored !== '') return stored;
      return pathBase(workspace && workspace.path) || message(t, 'pinnedUntitledWorkspace', {});
    }

    function isPinnableSummary(summary) {
      return Boolean(summary)
        && summary.blank !== true
        && summary.origin !== 'subagent'
        && summary.origin !== 'side';
    }

    /* --------------------------------------------------------------- components */

    function HeaderPinButton({
      sessionId,
      useWorkspaces,
      useSessions,
      useSessionAccess,
      togglePin,
      translate,
      t,
    }) {
      const tr = typeof t === 'function' ? t : translate;
      const pinned = useWorkspaces(state => Boolean(
        state && Array.isArray(state.pinnedSessionIds) && state.pinnedSessionIds.includes(sessionId),
      ));
      const archived = useWorkspaces(state => Boolean(
        state && Array.isArray(state.archivedSessionIds) && state.archivedSessionIds.includes(sessionId),
      ));
      const summary = useSessions(state => state && state.byId ? state.byId[sessionId] : undefined);
      const allowed = typeof useSessionAccess === 'function'
        ? useSessionAccess(sessionId, pinned ? 'workspace/unpinSession' : 'workspace/pinSession')
        : false;
      const [busy, setBusy] = useState(false);

      if (!summary || summary.blank === true || archived || !allowed) return null;

      const title = summaryTitle(summary, tr);
      const label = message(tr, pinned ? 'headerUnpin' : 'headerPin', {});
      const onClick = () => {
        if (busy) return;
        setBusy(true);
        Promise.resolve(togglePin(sessionId, pinned, title))
          .catch(() => {})
          .then(() => { setBusy(false); });
      };

      return h(
        'button',
        {
          type: 'button',
          className: 'dsp-header-btn' + (pinned ? ' is-pinned' : ''),
          'data-session-pin': 'header',
          'data-session-id': sessionId,
          'aria-label': label,
          'aria-pressed': pinned,
          'aria-busy': busy ? 'true' : undefined,
          disabled: busy,
          title: label,
          onClick,
        },
        h(IconPin, { filled: pinned, size: 16 }),
        busy ? h('span', { className: 'dsp-busy-dot', 'aria-hidden': 'true' }) : null,
      );
    }

    function PinnedRow({
      sessionId,
      title,
      workspaceName,
      workspacePath,
      openSession,
      onUnpin,
      useSessionAccess,
      t,
    }) {
      const allowed = typeof useSessionAccess === 'function'
        ? useSessionAccess(sessionId, 'workspace/unpinSession')
        : true;
      const [busy, setBusy] = useState(false);
      const wsName = workspaceName || message(t, 'pinnedUntitledWorkspace', {});
      const onUnpinClick = () => {
        if (busy) return;
        setBusy(true);
        Promise.resolve(onUnpin())
          .catch(() => {})
          .then(() => { setBusy(false); });
      };
      return h(
        'div',
        {
          className: 'dsp-pin-row',
          'data-session-pin': 'pinned-row',
          'data-session-id': sessionId,
          role: 'listitem',
        },
        h(
          'button',
          {
            type: 'button',
            className: 'dsp-pin-open',
            'data-session-pin': 'pinned-open',
            'aria-label': message(t, 'pinnedOpen', {}) + '：' + title + ' · ' + wsName,
            title: title + ' · ' + wsName,
            onClick: () => openSession(sessionId),
          },
          h('span', { className: 'dsp-pin-glyph', 'aria-hidden': 'true' }, h(IconPin, { filled: true, size: 13 })),
          h(
            'span',
            { className: 'dsp-pin-text' },
            h('span', { className: 'dsp-pin-title' }, title),
            h('span', { className: 'dsp-pin-workspace', title: workspacePath || wsName }, wsName),
          ),
        ),
        allowed
          ? h(
            'button',
            {
              type: 'button',
              className: 'dsp-pin-unpin',
              'data-session-pin': 'pinned-unpin',
              'aria-label': message(t, 'pinnedUnpin', {}) + '：' + title + ' · ' + wsName,
              title: message(t, 'pinnedUnpin', {}),
              'aria-busy': busy ? 'true' : undefined,
              disabled: busy,
              onClick: onUnpinClick,
            },
            h(IconPinOff, { size: 14 }),
          )
          : null,
      );
    }

    function PinnedSection({
      useWorkspaces,
      useSessions,
      useSessionAccess,
      openSession,
      togglePin,
      translate,
      t,
    }) {
      const tr = typeof t === 'function' ? t : translate;
      const items = useWorkspaces(state => state && Array.isArray(state.items) ? state.items : EMPTY_ARRAY);
      const pinnedIds = useWorkspaces(state => state && Array.isArray(state.pinnedSessionIds) ? state.pinnedSessionIds : EMPTY_ARRAY);
      const archivedIds = useWorkspaces(state => state && Array.isArray(state.archivedSessionIds) ? state.archivedSessionIds : EMPTY_ARRAY);
      const sessions = useSessions(state => state || EMPTY_SESSIONS);
      const [collapsed, setCollapsed] = useState(false);
      const sectionRef = useRef(null);
      const toggleRef = useRef(null);
      const pendingFocusRef = useRef(null);

      const rows = useMemo(() => {
        const archivedSet = new Set(archivedIds);
        const workspaceOf = new Map();
        for (const workspace of items) {
          if (!workspace || !Array.isArray(workspace.sessionIds)) continue;
          for (const id of workspace.sessionIds) workspaceOf.set(id, workspace);
        }
        const result = [];
        for (const id of pinnedIds) {
          if (archivedSet.has(id)) continue;
          const summary = sessions.byId ? sessions.byId[id] : undefined;
          if (!isPinnableSummary(summary)) continue;
          const workspace = workspaceOf.get(id);
          const workspaceName = workspaceLabel(workspace, tr)
            || pathBase(summary.cwd)
            || message(tr, 'pinnedUntitledWorkspace', {});
          const workspacePath = workspace && workspace.path
            ? String(workspace.path)
            : (summary.cwd ? String(summary.cwd) : '');
          result.push({
            sessionId: id,
            title: summaryTitle(summary, tr),
            workspaceName,
            workspacePath,
          });
        }
        return result;
      }, [pinnedIds, archivedIds, items, sessions, tr]);

      useLayoutEffect(() => {
        const pending = pendingFocusRef.current;
        if (!pending) return;
        pendingFocusRef.current = null;
        const section = sectionRef.current;
        const list = section && section.querySelector('[data-session-pin="pinned-list"]');
        if (!list) {
          if (toggleRef.current && typeof toggleRef.current.focus === 'function') {
            try { toggleRef.current.focus({ preventScroll: true }); } catch (_) { toggleRef.current.focus(); }
          }
          return;
        }
        const rowElements = Array.from(list.querySelectorAll('[data-session-pin="pinned-row"]'));
        if (rowElements.length === 0) {
          if (toggleRef.current && typeof toggleRef.current.focus === 'function') {
            try { toggleRef.current.focus({ preventScroll: true }); } catch (_) { toggleRef.current.focus(); }
          }
          return;
        }
        const targetRow = rowElements[Math.min(pending.index, rowElements.length - 1)];
        const target = targetRow && (targetRow.querySelector('[data-session-pin="pinned-open"]')
          || targetRow.querySelector('[data-session-pin="pinned-unpin"]'));
        if (target && typeof target.focus === 'function') {
          try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
        }
      }, [rows]);

      const unpinRow = (sessionId, title, index) => {
        pendingFocusRef.current = { index };
        return Promise.resolve(togglePin(sessionId, true, title)).then(result => {
          if (!result || result.ok !== true) pendingFocusRef.current = null;
          return result;
        });
      };

      const count = rows.length;
      const empty = count === 0;
      const label = message(tr, 'pinnedArea', {});
      const toggleLabel = message(tr, collapsed ? 'pinnedExpand' : 'pinnedCollapse', {});
      return h(
        'section',
        {
          className: 'dsp-pinned-zone',
          'data-session-pin': 'pinned-zone',
          'aria-label': label,
          ref: sectionRef,
        },
        h(
          'div',
          { className: 'dsp-pinned-head' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsp-pinned-toggle',
              ref: toggleRef,
              'data-session-pin': 'pinned-toggle',
              'aria-label': count > 0 ? label + ' · ' + String(count) : label,
              'aria-expanded': empty ? undefined : !collapsed,
              'aria-controls': empty ? undefined : 'dsp-pinned-list',
              'aria-disabled': empty ? 'true' : undefined,
              title: empty ? undefined : toggleLabel,
              onClick: () => {
                if (empty) return;
                setCollapsed(value => !value);
              },
            },
            empty
              ? null
              : h(
                'span',
                { className: 'dsp-pinned-chevron' + (collapsed ? ' is-collapsed' : ''), 'aria-hidden': 'true' },
                h(IconChevron, { size: 12, collapsed }),
              ),
            h('span', { className: 'dsp-pinned-label' }, label),
            !empty ? h('span', { className: 'dsp-pinned-count', 'aria-hidden': 'true' }, String(count)) : null,
          ),
        ),
        empty
          ? h('div', { className: 'dsp-pinned-empty' }, message(tr, 'pinnedEmpty', {}))
          : collapsed
            ? null
            : h(
              'div',
              {
                className: 'dsp-pinned-list',
                id: 'dsp-pinned-list',
                role: 'list',
                'data-session-pin': 'pinned-list',
              },
              rows.map((row, index) => h(PinnedRow, {
                key: row.sessionId,
                ...row,
                openSession,
                onUnpin: () => unpinRow(row.sessionId, row.title, index),
                useSessionAccess,
                t: tr,
              })),
            ),
      );
    }

    function WorkspaceArea({
      wide,
      getInnerWorkspace,
      openSession,
      togglePin,
      translate,
      localeService,
      t,
      useWorkspaces,
      useSessions,
      useSessionAccess,
      ...rest
    }) {
      const ownT = typeof t === 'function' ? t : translate;
      const innerRef = useRef(null);
      const [portalHost, setPortalHost] = useState(null);
      const inner = typeof getInnerWorkspace === 'function' ? getInnerWorkspace() : null;

      useLayoutEffect(() => {
        let disposed = false;
        let observer = null;
        let host = null;
        const attach = () => {
          if (disposed) return;
          const wrapper = innerRef.current;
          if (!wrapper) return;
          const header = wrapper.querySelector('.bw-root > .bw-header') || wrapper.querySelector('.bw-header');
          if (!header || !header.parentNode) return;
          if (!host) {
            host = document.createElement('div');
            host.className = 'dsp-pinned-host';
            host.setAttribute('data-session-pin', 'pinned-region-host');
          }
          if (header.nextSibling !== host) header.insertAdjacentElement('afterend', host);
          setPortalHost(previous => previous === host ? previous : host);
        };
        if (wide && inner) {
          attach();
          const wrapper = innerRef.current;
          if (wrapper && typeof MutationObserver !== 'undefined') {
            observer = new MutationObserver(() => { attach(); });
            observer.observe(wrapper, { childList: true, subtree: true });
          }
        }
        return () => {
          disposed = true;
          if (observer) observer.disconnect();
          if (host && host.parentNode) host.parentNode.removeChild(host);
          setPortalHost(null);
        };
      }, [wide, inner]);

      let innerProps = null;
      if (inner && typeof inner.component === 'function') {
        innerProps = Object.assign({}, rest, { wide, useWorkspaces, useSessions, useSessionAccess });
        let face = null;
        try {
          if (typeof inner.inject === 'function') face = inner.inject();
        } catch (error) {
          console.error('[session-pin] workspace browser inject failed', error);
        }
        if (face && typeof face === 'object') innerProps = Object.assign(innerProps, face);
        if (inner.locale && localeService && typeof localeService.bind === 'function') {
          try { innerProps.t = localeService.bind(inner.locale); } catch (_) { /* keep own t */ }
        }
      }

      const pinned = wide
        ? h(PinnedSection, {
          useWorkspaces,
          useSessions,
          useSessionAccess,
          openSession,
          togglePin,
          translate,
          t: ownT,
        })
        : null;
      const portalReady = Boolean(portalHost && createPortal);
      const inlinePinned = pinned && (!createPortal || !portalHost);

      return h(
        'div',
        {
          ref: innerRef,
          className: 'dsp-workspaces-host',
          'data-session-pin': 'workspace-host',
        },
        inlinePinned ? pinned : null,
        innerProps ? h(inner.component, innerProps) : null,
        portalReady ? createPortal(pinned, portalHost) : null,
      );
    }

    function SessionPinStatus({ subscribe, getSnapshot, dismissToast, translate, t }) {
      const tr = typeof t === 'function' ? t : translate;
      const [snapshot, setSnapshot] = useState(() => getSnapshot());

      useEffect(() => {
        let alive = true;
        const update = () => {
          if (alive) setSnapshot(getSnapshot());
        };
        update();
        const unsubscribe = subscribe(update);
        return () => {
          alive = false;
          if (typeof unsubscribe === 'function') unsubscribe();
        };
      }, [subscribe, getSnapshot]);

      const toast = snapshot && snapshot.toast ? snapshot.toast : null;
      return h(
        React.Fragment,
        null,
        h(StyleTag),
        // Persistent live regions: only their text changes, so assistive
        // technology reliably announces each pin result.
        h('div', {
          className: 'dsp-sr-only',
          role: 'status',
          'aria-live': 'polite',
          'aria-atomic': 'true',
        }, toast && toast.tone !== 'error' ? toast.text : ''),
        h('div', {
          className: 'dsp-sr-only',
          role: 'alert',
          'aria-live': 'assertive',
          'aria-atomic': 'true',
        }, toast && toast.tone === 'error' ? toast.text : ''),
        toast
          ? h(
            'div',
            {
              key: toast.id,
              className: 'dsp-toast is-' + (toast.tone === 'error' ? 'error' : 'success'),
              'data-session-pin': 'toast',
            },
            h(
              'span',
              { className: 'dsp-toast-icon', 'aria-hidden': 'true' },
              toast.tone === 'error' ? h(IconAlert, { size: 15 }) : h(IconCheck, { size: 15 }),
            ),
            h('span', { className: 'dsp-toast-text' }, toast.text),
            h(
              'button',
              {
                type: 'button',
                className: 'dsp-toast-close',
                'aria-label': message(tr, 'dismiss', {}),
                title: message(tr, 'dismiss', {}),
                onClick: dismissToast,
              },
              h(IconClose, { size: 12 }),
            ),
          )
          : null,
      );
    }

    /* -------------------------------------------------------------------- apply */

    function apply(ctx) {
      const slots = ctx.get('slots') || ctx.slots;
      const locale = ctx.get('locale') || ctx.locale;
      const uiWorkspace = ctx.get('uiWorkspace') || ctx.uiWorkspace;
      if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
        console.error('[session-pin] slot registry unavailable; plugin idle');
        return;
      }

      let translate = key => ZH[key] || EN[key] || String(key);
      if (locale && typeof locale.register === 'function' && typeof locale.bind === 'function') {
        ctx.effect(
          () => locale.register(NS, { en: EN, zh: ZH }),
          'session-pin: dictionaries',
        );
        try {
          translate = locale.bind(NS);
          if (typeof translate !== 'function') {
            translate = key => ZH[key] || EN[key] || String(key);
          }
        } catch (error) {
          console.warn('[session-pin] locale bind failed', error);
        }
      }

      const listeners = new Set();
      let snapshot = { toast: null };
      let toastSeq = 0;
      let toastTimer = null;

      const emit = () => {
        for (const listener of Array.from(listeners)) {
          try { listener(); } catch (error) { console.error('[session-pin] status listener failed', error); }
        }
      };
      const replace = next => {
        snapshot = next;
        emit();
      };
      const subscribe = listener => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      };
      const getSnapshot = () => snapshot;
      const dismissToast = () => {
        if (toastTimer !== null) {
          window.clearTimeout(toastTimer);
          toastTimer = null;
        }
        if (snapshot.toast !== null) replace({ toast: null });
      };
      const showToast = (tone, text) => {
        if (toastTimer !== null) {
          window.clearTimeout(toastTimer);
          toastTimer = null;
        }
        toastSeq += 1;
        const id = toastSeq;
        replace({ toast: { id, tone, text } });
        // Errors stay until dismissed or replaced so the reason remains
        // recoverable; successes clear themselves after a short hold.
        if (tone !== 'error') {
          toastTimer = window.setTimeout(() => {
            if (snapshot.toast && snapshot.toast.id === id) {
              toastTimer = null;
              replace({ toast: null });
            }
          }, 3200);
        }
      };
      ctx.effect(() => () => {
        if (toastTimer !== null) {
          window.clearTimeout(toastTimer);
          toastTimer = null;
        }
        listeners.clear();
      }, 'session-pin: status lifetime');

      const togglePin = async (sessionId, currentlyPinned, title) => {
        const service = ctx.get('uiWorkspace') || uiWorkspace;
        const method = service
          ? (currentlyPinned ? service.unpinSession : service.pinSession)
          : undefined;
        const safeTitle = title && String(title).trim() !== ''
          ? String(title)
          : message(translate, 'untitled', {});
        if (typeof method !== 'function') {
          showToast('error', message(translate, 'unavailable', {}));
          return { ok: false };
        }
        try {
          await method.call(service, sessionId);
          showToast(
            'success',
            message(translate, currentlyPinned ? 'unpinnedPrefix' : 'pinnedPrefix', { title: safeTitle }),
          );
          return { ok: true };
        } catch (error) {
          const reason = errorReason(error) || message(translate, 'tryAgain', {});
          showToast(
            'error',
            message(translate, currentlyPinned ? 'unpinFailPrefix' : 'pinFailPrefix', {
              title: safeTitle,
              message: reason,
            }),
          );
          return { ok: false };
        }
      };

      const openSession = sessionId => {
        const service = ctx.get('uiWorkspace') || uiWorkspace;
        if (service && typeof service.openSession === 'function') {
          service.openSession(sessionId);
        }
      };

      // The stock workspace browsing region has no extension seat between its
      // toolbar and the tree. Wrap its winning occupant at a lower priority,
      // render that occupant with its own injected face, and portal the pinned
      // area into a host inserted directly after the Better Workspace header.
      const getInnerWorkspace = () => {
        let entries = [];
        try { entries = slots.entries('sidebar.workspaces') || []; } catch (_) { entries = []; }
        let best = null;
        let bestPriority = Infinity;
        for (const entry of entries) {
          if (!entry || typeof entry.component !== 'function') continue;
          if (entry.component === WorkspaceArea) continue;
          if (entry.registrant === '@local/session-pin') continue;
          const priority = entry.options && typeof entry.options.priority === 'number'
            ? entry.options.priority
            : 0;
          if (priority < bestPriority) {
            best = entry;
            bestPriority = priority;
          }
        }
        return best;
      };

      slots.inject('shell.overlay', () => slots.register({
        name: 'shell.overlay',
        id: 'session-pin.status',
        order: 80,
        locale: NS,
        inject: () => ({ subscribe, getSnapshot, dismissToast, translate }),
      }, SessionPinStatus));

      slots.inject('conversation.session.header.utilities', () => slots.register({
        name: 'conversation.session.header.utilities',
        id: 'session-pin.header',
        order: 5,
        locale: NS,
        inject: () => ({ togglePin, translate }),
      }, HeaderPinButton));

      slots.inject('sidebar.workspaces', () => slots.register({
        name: 'sidebar.workspaces',
        priority: -2,
        locale: NS,
        inject: () => ({
          getInnerWorkspace,
          openSession,
          togglePin,
          translate,
          localeService: locale,
        }),
      }, WorkspaceArea));

    }

    return {
      name: '@local/session-pin',
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply,
    };
  },
});
