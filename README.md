# Direct Ancestor Paths (`webtrees-direct-ancestors`)

A standalone [webtrees](https://webtrees.net/) 2 custom module that finds and visualizes **all direct ancestor/descendant paths** between two individuals.

It is designed for family trees with pedigree collapse (implex), where:
- Shortest-path relationship charts omit additional direct lines, and
- Full pedigree or common-ancestor charts can become very large or run out of memory on deep trees.

---

## Features

- **Merged DAG Diagram**
  - Computes the exact pruned ancestor/descendant subgraph via bidirectional BFS, merging shared ancestors into a single box (no path cap or truncation required).
  - Renders native webtrees `chart-box` cards — preserving portrait thumbnails, active theme styling, privacy rules, and links to individual pages.
  - **Generation alignment** with subtle `Gen 0, Gen 1, …` guide lines: align from descendant, align from ancestor, or use a compact layout.
  - **Orientation**: Ancestor at top, Descendant at top, or Ancestor on left.
  - **Optional spouses**: Show spouses of individuals on direct paths, anchored beside their partner.
  - **Interactive navigation**: Click any card (outside its link) to highlight all direct paths passing through that person; drag to pan and scroll (or use toolbar buttons) to zoom and fit.
  - **Export & Share (SVG / PNG)**: Download the diagram as a vector SVG or high-resolution PNG, with an optional privacy toggle to anonymize individuals younger than *N* years before sharing outside the family.
- **Path List View**
  - Lists individual direct paths ordered shortest-first via bidirectional BFS + IDA\* (with a configurable maximum path limit, default 100, max 500).
  - Supports vertical side-by-side columns (Ancestor at top / Descendant at top) or horizontal wrapping chains (Ancestor on left), with relationship labels and optional spouses.
- **Direct-Path CoR Contribution**
  - Displays the uncorrected Coefficient of Relationship contribution ($\sum 2^{-g_i}$) across the direct paths alongside path count, unique individual count, and generation span.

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
2. Choose **Display** (**Merged diagram** or **Path list**), **Orientation**, **Generation alignment** (diagram view), and whether to **Show spouses**.
3. Click **view** (or **Swap individuals** to reverse the pair).

---

## License

- Module code: **GPL-3.0-or-later**
- Bundled `resources/js/elk.bundled.js` ([elkjs](https://github.com/kieler/elkjs)): **EPL-2.0**, Copyright Eclipse Foundation
