# GRID-PULSE v1.0

**Client-Side Data Grid, Profiler & Transformation Workbench** — available as a zero-dependency static web app and a standalone Android APK.

Built with vanilla HTML5, CSS3, and ES2023+ JavaScript (plus a native Kotlin/WebView Android wrapper), GRID-PULSE runs 100% locally with zero backend.

---

## Core Capabilities

- **Instant File Ingestion**: Drag-and-drop, file picker (`Ctrl/Cmd + O`), or raw paste (`Ctrl/Cmd + V`) for `.csv`, `.tsv`, `.json` / NDJSON, and `.xlsx` (native OOXML ZIP/XML reader). Handles UTF-8 BOM, multiline quoted fields, and ragged rows.
- **Typed Column Store & Schema Inference**: Samples up to 1,000 rows into `Map<string, ColumnVector>` (`INT`, `FLOAT`, `BOOLEAN`, `ISO_DATE`, `STRING`, nullable) with manual per-column type casting and live validation error highlighting.
- **Virtualized 60 FPS Grid**: Pooled DOM rows (`30px` row height + 10-row buffer) sustaining smooth scrolling up to 250,000+ rows, with sticky headers, pinned-left columns, column resizing, inline cell editing (`Enter` / `Esc`), and `Ctrl/Cmd + Z` undo.
- **Safe AST Filter Engine (No `eval`)**: Tokenizer + recursive-descent parser supporting `==`, `!=`, `>`, `<`, `>=`, `<=`, `CONTAINS`, `REGEX`, `~=`, `IS NULL`, `IS NOT NULL`, `AND`/`&&`, `OR`/`||`, `NOT`/`!`, backtick-quoted columns, and standalone `/regex/` matching.
- **Multi-Column Sorting**: Click headers or press `s` to cycle `ASC → DESC → NONE`; `Shift + Click` appends secondary sort keys (nulls always sort last).
- **Column Profiler Drawer (`p`)**: Real-time Count, Distinct, Null %, Min/Max, Mean, Median, Q1/Q3, StdDev, 16-bin SVG histogram, and Top-10 frequency bars with click-to-filter.
- **Quick Group-By / Pivot**: Aggregate 1–2 categorical columns with `COUNT`, `SUM`, `AVG`, `MIN`, `MAX`, grand totals, click-to-filter groups, and Pivot CSV export.
- **Zero-Dependency Export (`Ctrl/Cmd + E`)**: Export filtered or full datasets to `.xlsx` (pure-JS OOXML/ZIP builder), `.csv`, or `.json`.
- **Workspace Persistence**: Saves view state (filter, sort pipeline, hidden columns, column widths, pinned columns, saved presets) in `localStorage` keyed by SHA-256 hash, with `< 500 KB` snapshot quota protection.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl/Cmd + O` | Open local file |
| `Ctrl/Cmd + V` | Paste raw CSV / TSV / JSON |
| `h / j / k / l` or Arrows | Move active cell cursor |
| `g g` / `G` | Jump to first / last row |
| `Space` | Toggle row selection |
| `/` | Focus Filter Expression Bar |
| `p` | Toggle Column Profiler Drawer |
| `s` | Cycle sort on active column |
| `x` / `Shift + X` | Hide active column / Restore all |
| `Enter` / `Esc` | Edit active cell inline / Cancel |
| `Ctrl/Cmd + Z` | Undo last edit, cast, or column hide |
| `Ctrl/Cmd + E` | Open Export Modal |
| `?` | Toggle Keybind Cheat-Sheet |

---

## Running Locally (Web)

Serve the repository root over HTTP (required for ES modules):

```bash
python3 -m http.server 8765
```

Open `http://localhost:8765`.

### Run Engine Unit Tests

```bash
node --test tests/engine.test.mjs
```

---

## Building the Android APK

The [android/](android/) directory wraps the web workbench in a native Kotlin `WebViewAssetLoader` shell with Android Storage Access Framework (`OpenDocument` / `CreateDocument`) support for importing and exporting `.xlsx`, `.csv`, `.json`, and `.tsv` files.

```bash
cd android
./gradlew assembleDebug
```

The debug APK is output to `android/app/build/outputs/apk/debug/app-debug.apk`.
