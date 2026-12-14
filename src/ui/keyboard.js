/**
 * Keyboard-First Navigation & Shortcut Controller (PRD Section 4).
 */

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function attachKeyboardShortcuts(app, {
  grid,
  modals,
  filterInputEl,
  gridViewportEl,
  openFilePicker,
}) {
  let lastGTime = 0;
  let pendingSlashFocus = false;

  window.addEventListener('keyup', (e) => {
    if (pendingSlashFocus && e.key === '/') {
      pendingSlashFocus = false;
      filterInputEl.focus();
      filterInputEl.select();
    }
  });

  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const typing = isTypingTarget(document.activeElement);

    // Global Ctrl/Cmd + O
    if (mod && key.toLowerCase() === 'o') {
      e.preventDefault();
      openFilePicker();
      return;
    }

    // Global Ctrl/Cmd + E
    if (mod && key.toLowerCase() === 'e') {
      e.preventDefault();
      if (app.state.headers.length > 0) {
        modals.openExportModal();
      }
      return;
    }

    // Global Ctrl/Cmd + Z (Undo when not inside text inputs)
    if (mod && !e.shiftKey && key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      app.undo();
      return;
    }

    // Escape closes modals/popovers or blurs filter input back to grid
    if (key === 'Escape') {
      if (modals.hasOpenModal()) {
        e.preventDefault();
        modals.closeAllModals();
        gridViewportEl.focus({ preventScroll: true });
        return;
      }
      if (document.activeElement === filterInputEl) {
        e.preventDefault();
        gridViewportEl.focus({ preventScroll: true });
        return;
      }
    }

    // Ignore remaining shortcuts while typing in inputs/modals/inline editor
    if (typing || grid.isEditing() || modals.hasOpenModal()) {
      return;
    }

    // ? -> Keybind Cheat-Sheet
    if (key === '?') {
      e.preventDefault();
      modals.toggleHelpModal();
      return;
    }

    // / -> Focus Filter Expression Bar (focus on keyup so '/' is never inserted)
    if (key === '/') {
      e.preventDefault();
      pendingSlashFocus = true;
      return;
    }

    if (app.state.headers.length === 0) return;

    const visCols = app.getVisibleColumns();
    const maxRow = Math.max(0, app.state.visibleIndices.length - 1);
    const maxCol = Math.max(0, visCols.length - 1);

    // Vim & Arrow Navigation
    if (key === 'j' || key === 'ArrowDown') {
      e.preventDefault();
      app.setCursor(Math.min(maxRow, app.state.activeRow + 1), app.state.activeCol);
      grid.scrollActiveCellIntoView();
      return;
    }
    if (key === 'k' || key === 'ArrowUp') {
      e.preventDefault();
      app.setCursor(Math.max(0, app.state.activeRow - 1), app.state.activeCol);
      grid.scrollActiveCellIntoView();
      return;
    }
    if (key === 'h' || key === 'ArrowLeft') {
      e.preventDefault();
      app.setCursor(app.state.activeRow, Math.max(0, app.state.activeCol - 1));
      grid.scrollActiveCellIntoView();
      return;
    }
    if (key === 'l' || key === 'ArrowRight') {
      e.preventDefault();
      app.setCursor(app.state.activeRow, Math.min(maxCol, app.state.activeCol + 1));
      grid.scrollActiveCellIntoView();
      return;
    }

    // g g (first row) & Shift+G (last row)
    if (key === 'g' && !e.shiftKey && !mod) {
      const now = Date.now();
      if (now - lastGTime < 600) {
        e.preventDefault();
        app.setCursor(0, app.state.activeCol);
        grid.scrollActiveCellIntoView();
        lastGTime = 0;
      } else {
        lastGTime = now;
      }
      return;
    }
    if (key === 'G' || (key === 'g' && e.shiftKey)) {
      e.preventDefault();
      app.setCursor(maxRow, app.state.activeCol);
      grid.scrollActiveCellIntoView();
      return;
    }

    // Space -> Toggle row selection
    if (key === ' ') {
      e.preventDefault();
      const sourceIdx = app.state.visibleIndices[app.state.activeRow];
      if (sourceIdx !== undefined) {
        app.toggleRowSelection(sourceIdx);
      }
      return;
    }

    // p -> Toggle Column Profiler Drawer
    if (key === 'p' && !mod) {
      e.preventDefault();
      const activeCol = app.getActiveColumnName();
      if (!app.state.profilerOpen) {
        app.state.profilerCol = activeCol;
        app.state.profilerOpen = true;
      } else if (app.state.profilerCol !== activeCol) {
        app.state.profilerCol = activeCol;
      } else {
        app.state.profilerOpen = false;
      }
      app.emit('profiler');
      return;
    }

    // s -> Cycle sort on active column
    if (key === 's' && !mod) {
      e.preventDefault();
      const activeCol = app.getActiveColumnName();
      if (activeCol) app.cycleSort(activeCol, e.shiftKey);
      return;
    }

    // x -> Hide active column; Shift+X -> Restore all hidden columns
    if (key === 'x' && !e.shiftKey && !mod) {
      e.preventDefault();
      const activeCol = app.getActiveColumnName();
      if (activeCol) app.hideColumn(activeCol);
      return;
    }
    if ((key === 'X' || (key.toLowerCase() === 'x' && e.shiftKey)) && !mod) {
      e.preventDefault();
      app.restoreAllColumns();
      return;
    }

    // Enter -> Inline cell edit
    if (key === 'Enter' && !mod) {
      e.preventDefault();
      grid.startInlineEdit();
    }
  });
}
