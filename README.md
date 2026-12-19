# Direct Ancestor Paths (webtrees 2 custom module)

A standalone [webtrees 2](https://webtrees.net/) custom module that finds and visualizes **all direct ancestor/descendant paths** between two individuals — designed for trees with pedigree collapse (implex) where shortest-path charts omit connections and full pedigree/common-ancestor charts blow up in size or memory.

## Features

- **Merged DAG Diagram (powered by `elkjs`)**:
  - Computes the exact pruned ancestor/descendant subgraph via bidirectional BFS (no path cap or truncation needed for the diagram view).
  - Renders native webtrees `chart-box` cards (preserving portrait thumbnails, active theme styling, privacy rules, and profile links).
  - Supports **Ancestor at top**, **Descendant at top**, and **Ancestor on left** orientations.
  - Optional **Show spouses** toggle that attaches off-path spouses next to their partner using ELK port anchoring.
  - Interactive **click-to-highlight** (click any card to highlight all direct paths passing through that person) plus drag-to-pan and scroll-to-zoom.
- **Path List View**:
  - Enumerates direct paths ordered shortest-first via bidirectional BFS + IDA\* (with configurable maximum path cap, default 100).
- **Zero external runtime dependencies**:
  - Works on stock webtrees 2.1 / 2.2 without requiring Vesta or server-side Graphviz (`elk.bundled.js` is bundled locally).

## Installation

1. Copy or clone this repository into your webtrees `modules_v4/` directory:
   ```bash
   cd /path/to/webtrees/modules_v4
   git clone https://github.com/ghvandoorn/webtrees-direct-ancestors.git
   ```
2. In webtrees, go to **Control Panel → Modules → Charts** and enable **Direct ancestor paths**.
3. Open **Charts → Direct ancestor paths** (or select it from any individual's chart menu).

## License

GPL-3.0-or-later (bundled `elk.bundled.js` is EPL-2.0, Copyright Eclipse Foundation).
