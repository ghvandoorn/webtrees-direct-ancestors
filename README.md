# Direct Ancestor Paths (`webtrees-direct-ancestors`)

A standalone [webtrees](https://webtrees.net/) 2 custom module that finds and visualizes **all direct ancestor/descendant paths** between one or more descendants and a target ancestor.

It is designed for family trees with pedigree collapse (implex), where:
- Shortest-path relationship charts omit additional direct lines, and
- Full pedigree or common-ancestor charts can become very large or run out of memory on deep trees.

![Merged DAG diagram showing direct ancestor paths](docs/merged-diagram.png)

---

## Features

- **Merged DAG Diagram**
  - Computes the exact pruned ancestor/descendant subgraph via bidirectional BFS, merging shared ancestors into a single box (no path cap or truncation required).
  - Supports **one or multiple descendants** tracing up to a shared ancestor — useful for cousin collaboration and DNA triangulation.
  - Renders native webtrees `chart-box` cards — preserving portrait thumbnails, active theme styling, privacy rules, and links to individual pages.
  - Highlights **convergence points** with path-count badges (e.g. `4 paths`) and **shared ancestors** across multiple descendants with purple `Shared` badges.
  - Supports **generation alignment** with subtle `Gen 0, Gen 1, …` guide lines, all **4 orientations**, optional **spouses**, **fullscreen mode**, click-to-highlight, and pan/zoom.
  - **Export & Share (SVG / PNG)** with embedded portrait thumbnails and an optional privacy toggle to anonymize individuals younger than *N* years before sharing outside the family.
- **Path List View**
  - Lists individual direct paths ordered shortest-first via bidirectional BFS + IDA\* (grouped per descendant when multiple descendants are selected).
  - Supports vertical side-by-side columns or horizontal wrapping chains, with localized relationship labels and optional spouses.
- **Direct-Path CoR Contribution**
  - Displays the uncorrected Coefficient of Relationship contribution ($\sum 2^{-g_i}$) across the direct paths alongside path count, unique individual count, and generation span.

---

## Available Options

### Chart Form Options

| Option | Values / Behavior | Applies to |
| --- | --- | --- |
| **Descendant(s)** | Select one descendant, or click **+ Add another descendant** to trace multiple cousins/siblings to the same ancestor. Single-pair lookups also auto-detect direction symmetrically if entered in reverse order. | Both views |
| **Ancestor** | The target ancestor to trace direct lines to. | Both views |
| **Display** | **Merged diagram** (interactive DAG merging shared ancestors) or **Path list** (individual linear chains ordered shortest first). | Both views |
| **Orientation** | **Ancestor at top**, **Descendant at top**, **Ancestor on left**, or **Ancestor on right**. In Path list mode, top/bottom orientations display vertical side-by-side columns while left/right display horizontal wrapping chains. | Both views |
| **Generation alignment** | **Align generations from descendant** (parents at Gen 1, grandparents at Gen 2, …), **Align generations from ancestor** (target ancestor at Gen 0; default when multiple descendants are selected), or **Compact** (minimizes connecting line length without generation guides). | Merged diagram |
| **Show spouses** | Attaches co-parents from traversed families beside their partner on direct paths (styled with a dashed border to distinguish off-path spouses). | Both views |
| **Maximum paths** | Caps how many shortest paths are enumerated per descendant (`1–500`, default `100`). | Path list |

### Diagram Toolbar & Interactive Controls

- **Click any box** (outside its profile link) to highlight all direct paths passing through that person; click again or press **Clear selection** to reset.
- **Drag to pan** and **scroll to zoom**, or use **`+`**, **`−`**, **`Fit`**, and **`100%`**.
- **Fullscreen** expands the diagram to fill the browser window (`Esc` or **Exit fullscreen** to return).
- **Export** opens the download bar with:
  - **Anonymize individuals younger than *N* years** (default `100` years, with a live count of how many individuals will be redacted): replaces matching individuals (including endpoints in the title and spouses) with *Private* cards and omits their dates and photos.
  - **Download SVG** (self-contained vector file with embedded portrait thumbnails for non-anonymized individuals) and **Download PNG** (high-resolution 2× raster image).

---

## Requirements & Dependencies

### Required
- **[webtrees](https://webtrees.net/) 2.1 or 2.2** — download from the [webtrees releases page](https://github.com/fisharebest/webtrees/releases).
- **PHP 8.0 or later** (standard for webtrees 2.1+ / 2.2+).

### Not Required
- **No other webtrees custom modules are required.** This module is completely standalone and does **not** depend on Vesta (`vesta_common` / `vesta_extended_relationships`) or any other plugin.
- **No Composer, Node.js, or server-side Graphviz (`dot`) installation is required.**

### Bundled Third-Party Library (No Separate Install Needed)
- **[elkjs](https://github.com/kieler/elkjs) v0.9.3** ([npm](https://www.npmjs.com/package/elkjs)) — Eclipse Layout Kernel for layered DAG layout in the browser. Pre-bundled at `resources/js/elk.bundled.js` so no CDN access or build step is needed.

---

## Installation

### Option 1: Install via Git (Recommended)

1. Clone this repository into your webtrees `modules_v4/` directory:
   ```bash
   cd /path/to/webtrees/modules_v4
   git clone https://github.com/ghvandoorn/webtrees-direct-ancestors.git
   ```
2. Log in to webtrees as an administrator.
3. Go to **Control Panel → Modules → Charts** and enable **Direct ancestor paths**.

### Option 2: Install from ZIP Download

1. Download the repository ZIP from [GitHub](https://github.com/ghvandoorn/webtrees-direct-ancestors/archive/refs/heads/main.zip).
2. Extract the archive into your webtrees `modules_v4/` directory.
3. **Rename the extracted folder** from `webtrees-direct-ancestors-main` to `webtrees-direct-ancestors` (webtrees requires custom module folder names in `modules_v4/` to be **30 characters or fewer** and contain no dots or spaces).
4. In webtrees, go to **Control Panel → Modules → Charts** and enable **Direct ancestor paths**.

---

## Upgrading

- **Git install:** Run `git pull` inside `modules_v4/webtrees-direct-ancestors` and hard-refresh your browser (`Ctrl+Shift+R` / `Cmd+Shift+R`) to reload updated CSS/JS assets.
- **ZIP install:** Replace the contents of `modules_v4/webtrees-direct-ancestors` with the new files and hard-refresh your browser.

---

## Usage

1. Open **Charts → Direct ancestor paths** from the main menu, or open any individual's page and choose **Direct ancestor paths** from their chart menu (if your user account is linked to an individual in the tree, both individuals are pre-filled automatically).
2. Select one or more **Descendant(s)** and an **Ancestor**, then choose your **Display**, **Orientation**, **Generation alignment**, and **Spouses** preferences.
3. Click **view** (or **Swap individuals** for single-pair lookups).

---

## License

- Module code: **GPL-3.0-or-later**
- Bundled `resources/js/elk.bundled.js` ([elkjs](https://github.com/kieler/elkjs)): **EPL-2.0**, Copyright Eclipse Foundation
