<?php

declare(strict_types=1);

namespace Ghvandoorn\Webtrees\DirectAncestors;

use Fisharebest\Webtrees\DB;
use Fisharebest\Webtrees\Family;
use Fisharebest\Webtrees\Individual;
use Fisharebest\Webtrees\Registry;
use Fisharebest\Webtrees\Tree;

use function array_keys;
use function array_map;
use function array_pop;
use function array_reverse;
use function array_values;
use function count;
use function max;
use function min;
use function usort;

class DirectAncestorService
{
    /**
     * Build the pruned DAG containing all individuals and parent-child edges
     * lying on at least one direct ancestor/descendant path between two individuals.
     *
     * @param Individual $individual1
     * @param Individual $individual2
     * @param bool       $include_spouses
     *
     * @return array<string, mixed>
     */
    public function buildDirectSubgraph(
        Individual $individual1,
        Individual $individual2,
        bool $include_spouses = false
    ): array {
        $tree  = $individual1->tree();
        $xref1 = $individual1->xref();
        $xref2 = $individual2->xref();

        if ($xref1 === $xref2) {
            return $this->emptySubgraph();
        }

        $graph = $this->loadParentGraph($tree);

        $descendant_xref = $xref1;
        $ancestor_xref   = $xref2;
        $pruned          = $this->pruneSubgraph($graph, $descendant_xref, $ancestor_xref);

        if ($pruned === null) {
            $descendant_xref = $xref2;
            $ancestor_xref   = $xref1;
            $pruned          = $this->pruneSubgraph($graph, $descendant_xref, $ancestor_xref);
        }

        if ($pruned === null) {
            return $this->emptySubgraph();
        }

        $dist_to_ancestor = $pruned['dist_to_ancestor'];

        // Extract visible individual nodes and direct (parent -> child) edges
        // along with the traversed FAM records.
        /** @var array<string, Individual> $individuals */
        $individuals = [];
        /** @var array<string, bool> $traversed_fams */
        $traversed_fams = [];
        /** @var array<string, array{parent: string, child: string, fam: string}> $edge_map */
        $edge_map = [];

        foreach (array_keys($dist_to_ancestor) as $node_xref) {
            $record = Registry::gedcomRecordFactory()->make((string) $node_xref, $tree);
            if ($record instanceof Individual && $record->canShow()) {
                $individuals[$record->xref()] = $record;
            }
        }

        if (!isset($individuals[$descendant_xref], $individuals[$ancestor_xref])) {
            return $this->emptySubgraph();
        }

        foreach (array_keys($individuals) as $child_xref) {
            if (!isset($graph[$child_xref])) {
                continue;
            }
            foreach (array_keys($graph[$child_xref]) as $fam_xref) {
                $fam_xref = (string) $fam_xref;
                if (!isset($dist_to_ancestor[$fam_xref]) || !isset($graph[$fam_xref])) {
                    continue;
                }
                foreach (array_keys($graph[$fam_xref]) as $parent_xref) {
                    $parent_xref = (string) $parent_xref;
                    if (!isset($individuals[$parent_xref])) {
                        continue;
                    }
                    $traversed_fams[$fam_xref] = true;
                    $edge_key = $parent_xref . '->' . $child_xref;
                    if (!isset($edge_map[$edge_key])) {
                        $edge_map[$edge_key] = [
                            'parent' => $parent_xref,
                            'child'  => $child_xref,
                            'fam'    => $fam_xref,
                        ];
                    }
                }
            }
        }

        // Prune again on the privacy-filtered individual graph so no dead-ends remain.
        $children_of = [];
        $parents_of  = [];
        foreach ($edge_map as $edge) {
            $children_of[$edge['parent']][$edge['child']] = true;
            $parents_of[$edge['child']][$edge['parent']]  = true;
        }

        $reachable_up   = $this->bfsReachable($parents_of, $descendant_xref);
        $reachable_down = $this->bfsReachable($children_of, $ancestor_xref);

        $kept_individuals = [];
        foreach ($individuals as $xref => $indi) {
            if (isset($reachable_up[$xref], $reachable_down[$xref])) {
                $kept_individuals[$xref] = $indi;
            }
        }

        if (!isset($kept_individuals[$descendant_xref], $kept_individuals[$ancestor_xref])) {
            return $this->emptySubgraph();
        }

        $edges = [];
        $clean_children = [];
        $clean_parents  = [];
        foreach ($edge_map as $edge) {
            if (isset($kept_individuals[$edge['parent']], $kept_individuals[$edge['child']])) {
                $edges[] = $edge;
                $clean_children[$edge['parent']][] = $edge['child'];
                $clean_parents[$edge['child']][]   = $edge['parent'];
            }
        }

        // Compute exact path count and min/max generation depth via DP on the DAG.
        $path_stats = $this->computeDagPathStats($clean_children, $ancestor_xref, $descendant_xref);

        // Compute convergence/split hotspot path counts for intermediate nodes.
        $convergence_counts = $this->computeConvergenceCounts(
            $clean_children,
            $clean_parents,
            $ancestor_xref,
            $descendant_xref,
            array_keys($kept_individuals)
        );

        // Optionally attach off-path spouses from traversed families.
        /** @var array<string, Individual[]> $spouses_by_parent */
        $spouses_by_parent = [];
        /** @var array<string, array{0: string, 1: string}> $on_path_couples */
        $on_path_couples = [];

        if ($include_spouses) {
            foreach (array_keys($traversed_fams) as $fam_xref) {
                $family = Registry::familyFactory()->make((string) $fam_xref, $tree);
                if (!$family instanceof Family || !$family->canShow()) {
                    continue;
                }

                $husband = $family->husband();
                $wife    = $family->wife();

                $husb_on = $husband instanceof Individual && isset($kept_individuals[$husband->xref()]);
                $wife_on = $wife instanceof Individual && isset($kept_individuals[$wife->xref()]);

                if ($husb_on && $wife_on) {
                    $pair_key = $husband->xref() < $wife->xref()
                        ? $husband->xref() . ':' . $wife->xref()
                        : $wife->xref() . ':' . $husband->xref();
                    $on_path_couples[$pair_key] = [$husband->xref(), $wife->xref()];
                } elseif ($husb_on && $wife instanceof Individual && $wife->canShow()) {
                    $spouses_by_parent[$husband->xref()][$wife->xref()] = $wife;
                } elseif ($wife_on && $husband instanceof Individual && $husband->canShow()) {
                    $spouses_by_parent[$wife->xref()][$husband->xref()] = $husband;
                }
            }
        }

        return [
            'found'              => true,
            'is_multi'           => false,
            'ancestor'           => $kept_individuals[$ancestor_xref],
            'descendant'         => $kept_individuals[$descendant_xref],
            'descendants'        => [$kept_individuals[$descendant_xref]],
            'descendant_xrefs'   => [$descendant_xref],
            'descendant_stats'   => [],
            'shared_ancestors'   => [],
            'individuals'        => $kept_individuals,
            'edges'              => $edges,
            'spouses_by_parent'  => $spouses_by_parent,
            'on_path_couples'    => array_values($on_path_couples),
            'total_paths'        => $path_stats['total_paths'],
            'min_generations'    => $path_stats['min_generations'],
            'max_generations'    => $path_stats['max_generations'],
            'direct_cor'         => $path_stats['direct_cor'],
            'convergence_counts' => $convergence_counts,
        ];
    }

    /**
     * Build the pruned DAG for one or more descendants tracing upward to a single ancestor.
     * Falls back to symmetric single-pair logic when only one descendant is provided.
     *
     * @param Individual[] $descendants
     * @param Individual   $ancestor
     * @param bool         $include_spouses
     *
     * @return array<string, mixed>
     */
    public function buildMultiDirectSubgraph(
        array $descendants,
        Individual $ancestor,
        bool $include_spouses = false
    ): array {
        if (count($descendants) === 0) {
            return $this->emptySubgraph();
        }
        if (count($descendants) === 1) {
            return $this->buildDirectSubgraph($descendants[0], $ancestor, $include_spouses);
        }

        $tree          = $ancestor->tree();
        $ancestor_xref = $ancestor->xref();

        /** @var array<string, Individual> $requested_descendants */
        $requested_descendants = [];
        foreach ($descendants as $desc) {
            if ($desc->xref() !== $ancestor_xref && !isset($requested_descendants[$desc->xref()])) {
                $requested_descendants[$desc->xref()] = $desc;
            }
        }

        if ($requested_descendants === []) {
            return $this->emptySubgraph();
        }

        $graph  = $this->loadParentGraph($tree);
        $pruned = $this->pruneMultiSubgraph($graph, array_keys($requested_descendants), $ancestor_xref);

        if ($pruned === null) {
            return $this->emptySubgraph();
        }

        $dist_to_ancestor = $pruned['dist_to_ancestor'];

        /** @var array<string, Individual> $individuals */
        $individuals = [];
        /** @var array<string, bool> $traversed_fams */
        $traversed_fams = [];
        /** @var array<string, array{parent: string, child: string, fam: string}> $edge_map */
        $edge_map = [];

        foreach (array_keys($dist_to_ancestor) as $node_xref) {
            $record = Registry::gedcomRecordFactory()->make((string) $node_xref, $tree);
            if ($record instanceof Individual && $record->canShow()) {
                $individuals[$record->xref()] = $record;
            }
        }

        if (!isset($individuals[$ancestor_xref])) {
            return $this->emptySubgraph();
        }

        foreach (array_keys($individuals) as $child_xref) {
            if (!isset($graph[$child_xref])) {
                continue;
            }
            foreach (array_keys($graph[$child_xref]) as $fam_xref) {
                $fam_xref = (string) $fam_xref;
                if (!isset($dist_to_ancestor[$fam_xref]) || !isset($graph[$fam_xref])) {
                    continue;
                }
                foreach (array_keys($graph[$fam_xref]) as $parent_xref) {
                    $parent_xref = (string) $parent_xref;
                    if (!isset($individuals[$parent_xref])) {
                        continue;
                    }
                    $traversed_fams[$fam_xref] = true;
                    $edge_key = $parent_xref . '->' . $child_xref;
                    if (!isset($edge_map[$edge_key])) {
                        $edge_map[$edge_key] = [
                            'parent' => $parent_xref,
                            'child'  => $child_xref,
                            'fam'    => $fam_xref,
                        ];
                    }
                }
            }
        }

        $children_of = [];
        $parents_of  = [];
        foreach ($edge_map as $edge) {
            $children_of[$edge['parent']][$edge['child']] = true;
            $parents_of[$edge['child']][$edge['parent']]  = true;
        }

        $reachable_down = $this->bfsReachable($children_of, $ancestor_xref);
        $reachable_up   = [];
        /** @var array<string, array<string, bool>> $up_by_descendant */
        $up_by_descendant = [];

        foreach ($requested_descendants as $dxref => $desc) {
            if (isset($individuals[$dxref], $reachable_down[$dxref])) {
                $up = $this->bfsReachable($parents_of, $dxref);
                if (isset($up[$ancestor_xref])) {
                    $up_by_descendant[$dxref] = $up;
                    foreach (array_keys($up) as $u) {
                        $reachable_up[$u] = true;
                    }
                }
            }
        }

        if ($up_by_descendant === []) {
            return $this->emptySubgraph();
        }

        $kept_individuals = [];
        foreach ($individuals as $xref => $indi) {
            if (isset($reachable_up[$xref], $reachable_down[$xref])) {
                $kept_individuals[$xref] = $indi;
            }
        }

        $edges          = [];
        $clean_children = [];
        $clean_parents  = [];
        foreach ($edge_map as $edge) {
            if (isset($kept_individuals[$edge['parent']], $kept_individuals[$edge['child']])) {
                $edges[]                           = $edge;
                $clean_children[$edge['parent']][] = $edge['child'];
                $clean_parents[$edge['child']][]   = $edge['parent'];
            }
        }

        $descendant_stats   = [];
        $connected_desc     = [];
        $total_paths        = 0;
        $overall_min_gen    = PHP_INT_MAX;
        $overall_max_gen    = 0;
        $connected_xref_set = [];

        foreach ($requested_descendants as $dxref => $desc) {
            if (!isset($up_by_descendant[$dxref])) {
                $descendant_stats[$dxref] = [
                    'individual'      => $desc,
                    'found'           => false,
                    'total_paths'     => 0,
                    'min_generations' => 0,
                    'max_generations' => 0,
                    'direct_cor'      => 0.0,
                ];
                continue;
            }

            $stats = $this->computeDagPathStats($clean_children, $ancestor_xref, $dxref);
            $descendant_stats[$dxref] = [
                'individual'      => $desc,
                'found'           => $stats['total_paths'] > 0,
                'total_paths'     => $stats['total_paths'],
                'min_generations' => $stats['min_generations'],
                'max_generations' => $stats['max_generations'],
                'direct_cor'      => $stats['direct_cor'],
            ];

            if ($stats['total_paths'] > 0) {
                $connected_desc[]           = $desc;
                $connected_xref_set[$dxref] = true;
                $total_paths               += $stats['total_paths'];
                $overall_min_gen            = min($overall_min_gen, $stats['min_generations']);
                $overall_max_gen            = max($overall_max_gen, $stats['max_generations']);
            }
        }

        if ($connected_desc === []) {
            return $this->emptySubgraph();
        }

        // Identify intermediate ancestors shared by >= 2 connected descendants.
        $shared_ancestors = [];
        foreach (array_keys($kept_individuals) as $xref) {
            if ($xref === $ancestor_xref || isset($connected_xref_set[$xref])) {
                continue;
            }
            $reach_count = 0;
            foreach ($up_by_descendant as $up) {
                if (isset($up[$xref])) {
                    $reach_count++;
                }
            }
            if ($reach_count >= 2) {
                $shared_ancestors[$xref] = $reach_count;
            }
        }

        $convergence_counts = $this->computeMultiConvergenceCounts(
            $clean_children,
            $clean_parents,
            $ancestor_xref,
            array_keys($connected_xref_set),
            array_keys($kept_individuals)
        );

        /** @var array<string, array<string, Individual>> $spouses_by_parent */
        $spouses_by_parent = [];
        /** @var array<string, array{0: string, 1: string}> $on_path_couples */
        $on_path_couples = [];

        if ($include_spouses) {
            foreach (array_keys($traversed_fams) as $fam_xref) {
                $family = Registry::familyFactory()->make((string) $fam_xref, $tree);
                if (!$family instanceof Family || !$family->canShow()) {
                    continue;
                }

                $husband = $family->husband();
                $wife    = $family->wife();

                $husb_on = $husband instanceof Individual && isset($kept_individuals[$husband->xref()]);
                $wife_on = $wife instanceof Individual && isset($kept_individuals[$wife->xref()]);

                if ($husb_on && $wife_on) {
                    $pair_key = $husband->xref() < $wife->xref()
                        ? $husband->xref() . ':' . $wife->xref()
                        : $wife->xref() . ':' . $husband->xref();
                    $on_path_couples[$pair_key] = [$husband->xref(), $wife->xref()];
                } elseif ($husb_on && $wife instanceof Individual && $wife->canShow()) {
                    $spouses_by_parent[$husband->xref()][$wife->xref()] = $wife;
                } elseif ($wife_on && $husband instanceof Individual && $husband->canShow()) {
                    $spouses_by_parent[$wife->xref()][$husband->xref()] = $husband;
                }
            }
        }

        return [
            'found'              => true,
            'is_multi'           => true,
            'ancestor'           => $kept_individuals[$ancestor_xref],
            'descendant'         => $connected_desc[0],
            'descendants'        => $connected_desc,
            'descendant_xrefs'   => array_keys($connected_xref_set),
            'descendant_stats'   => $descendant_stats,
            'shared_ancestors'   => $shared_ancestors,
            'individuals'        => $kept_individuals,
            'edges'              => $edges,
            'spouses_by_parent'  => $spouses_by_parent,
            'on_path_couples'    => array_values($on_path_couples),
            'total_paths'        => $total_paths,
            'min_generations'    => $overall_min_gen === PHP_INT_MAX ? 0 : $overall_min_gen,
            'max_generations'    => $overall_max_gen,
            'direct_cor'         => 0.0,
            'convergence_counts' => $convergence_counts,
        ];
    }

    /**
     * Enumerate up to $max_paths shortest simple direct paths between two individuals.
     * Each returned path alternates individual and family XREFs: [indi, fam, indi, ...].
     *
     * @param Individual $individual1
     * @param Individual $individual2
     * @param int        $max_paths
     *
     * @return array<string, mixed>
     */
    public function findDirectPaths(
        Individual $individual1,
        Individual $individual2,
        int $max_paths = 100
    ): array {
        $tree  = $individual1->tree();
        $xref1 = $individual1->xref();
        $xref2 = $individual2->xref();

        if ($xref1 === $xref2 || $max_paths <= 0) {
            return [
                'found'      => false,
                'paths'      => [],
                'truncated'  => false,
                'ancestor'   => null,
                'descendant' => null,
            ];
        }

        $graph     = $this->loadParentGraph($tree);
        $truncated = false;

        $descendant = $individual1;
        $ancestor   = $individual2;
        $raw_paths  = $this->enumerateDirectPaths($graph, $xref1, $xref2, $max_paths, $truncated);

        if ($raw_paths === []) {
            $descendant = $individual2;
            $ancestor   = $individual1;
            $raw_paths  = $this->enumerateDirectPaths($graph, $xref2, $xref1, $max_paths, $truncated);
            $raw_paths  = array_map('array_reverse', $raw_paths);
        }

        // Filter out paths that cross private individuals or families.
        $visible_paths = [];
        foreach ($raw_paths as $path) {
            $all_visible = true;
            foreach ($path as $idx => $xref) {
                $record = $idx % 2 === 0
                    ? Registry::individualFactory()->make($xref, $tree)
                    : Registry::familyFactory()->make($xref, $tree);
                if ($record === null || !$record->canShow()) {
                    $all_visible = false;
                    break;
                }
            }
            if ($all_visible) {
                $visible_paths[] = $path;
            }
        }

        usort($visible_paths, static function (array $a, array $b): int {
            return count($a) <=> count($b);
        });

        return [
            'found'      => $visible_paths !== [],
            'is_multi'   => false,
            'paths'      => $visible_paths,
            'truncated'  => $truncated,
            'ancestor'   => $ancestor,
            'descendant' => $descendant,
            'groups'     => [],
        ];
    }

    /**
     * Enumerate direct paths for one or more descendants to a single ancestor.
     *
     * @param Individual[] $descendants
     * @param Individual   $ancestor
     * @param int          $max_paths
     *
     * @return array<string, mixed>
     */
    public function findMultiDirectPaths(
        array $descendants,
        Individual $ancestor,
        int $max_paths = 100
    ): array {
        if (count($descendants) <= 1) {
            $single = count($descendants) === 1
                ? $this->findDirectPaths($descendants[0], $ancestor, $max_paths)
                : ['found' => false, 'paths' => [], 'truncated' => false, 'ancestor' => $ancestor, 'descendant' => null];
            $single['is_multi'] = false;
            $single['groups']   = [];
            return $single;
        }

        $tree          = $ancestor->tree();
        $ancestor_xref = $ancestor->xref();
        $graph         = $this->loadParentGraph($tree);
        $groups        = [];
        $any_found     = false;
        $seen          = [];

        foreach ($descendants as $desc) {
            $dxref = $desc->xref();
            if ($dxref === $ancestor_xref || isset($seen[$dxref])) {
                continue;
            }
            $seen[$dxref] = true;

            $truncated = false;
            $raw_paths = $this->enumerateDirectPaths($graph, $dxref, $ancestor_xref, $max_paths, $truncated);

            $visible_paths = [];
            foreach ($raw_paths as $path) {
                $all_visible = true;
                foreach ($path as $idx => $xref) {
                    $record = $idx % 2 === 0
                        ? Registry::individualFactory()->make($xref, $tree)
                        : Registry::familyFactory()->make($xref, $tree);
                    if ($record === null || !$record->canShow()) {
                        $all_visible = false;
                        break;
                    }
                }
                if ($all_visible) {
                    $visible_paths[] = $path;
                }
            }

            usort($visible_paths, static function (array $a, array $b): int {
                return count($a) <=> count($b);
            });

            if ($visible_paths !== []) {
                $any_found = true;
            }

            $groups[] = [
                'descendant' => $desc,
                'found'      => $visible_paths !== [],
                'paths'      => $visible_paths,
                'truncated'  => $truncated,
            ];
        }

        return [
            'found'      => $any_found,
            'is_multi'   => true,
            'ancestor'   => $ancestor,
            'descendant' => $descendants[0],
            'paths'      => [],
            'truncated'  => false,
            'groups'     => $groups,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function emptySubgraph(): array
    {
        return [
            'found'              => false,
            'is_multi'           => false,
            'ancestor'           => null,
            'descendant'         => null,
            'descendants'        => [],
            'descendant_xrefs'   => [],
            'descendant_stats'   => [],
            'shared_ancestors'   => [],
            'individuals'        => [],
            'edges'              => [],
            'spouses_by_parent'  => [],
            'on_path_couples'    => [],
            'total_paths'        => 0,
            'min_generations'    => 0,
            'max_generations'    => 0,
            'direct_cor'         => 0.0,
            'convergence_counts' => [],
        ];
    }

    /**
     * Load the upward-only FAMC/HUSB/WIFE graph for a tree.
     *
     * @param Tree $tree
     *
     * @return array<string, array<string, bool>>
     */
    private function loadParentGraph(Tree $tree): array
    {
        $rows = DB::table('link')
            ->where('l_file', '=', $tree->id())
            ->whereIn('l_type', ['FAMC', 'HUSB', 'WIFE'])
            ->select(['l_from', 'l_to'])
            ->get();

        $graph = [];
        foreach ($rows as $row) {
            $graph[(string) $row->l_from][(string) $row->l_to] = true;
        }

        return $graph;
    }

    /**
     * Bidirectional BFS pruning: forward from descendant (stopping at ancestor),
     * then backward from ancestor to retain only nodes on at least one direct path.
     *
     * @param array<string, array<string, bool>> $graph
     * @param string                             $descendant
     * @param string                             $ancestor
     *
     * @return array{dist_to_ancestor: array<string, int>}|null
     */
    private function pruneSubgraph(array $graph, string $descendant, string $ancestor): ?array
    {
        $visited          = [$descendant => true];
        $reverse_edges    = [];
        $queue            = [$descendant];
        $head             = 0;
        $reached_ancestor = false;

        while ($head < count($queue)) {
            $curr = $queue[$head++];
            if ($curr === $ancestor) {
                $reached_ancestor = true;
                continue;
            }
            if (!isset($graph[$curr])) {
                continue;
            }
            foreach ($graph[$curr] as $next => $_) {
                $next = (string) $next;
                $reverse_edges[$next][$curr] = true;
                if ($next === $ancestor) {
                    $reached_ancestor = true;
                }
                if (!isset($visited[$next])) {
                    $visited[$next] = true;
                    $queue[]        = $next;
                }
            }
        }

        if (!$reached_ancestor) {
            return null;
        }

        $dist_to_ancestor = [$ancestor => 0];
        $rev_queue        = [$ancestor];
        $head             = 0;

        while ($head < count($rev_queue)) {
            $curr = $rev_queue[$head++];
            if (!isset($reverse_edges[$curr])) {
                continue;
            }
            $next_dist = $dist_to_ancestor[$curr] + 1;
            foreach ($reverse_edges[$curr] as $child => $_) {
                $child = (string) $child;
                if (!isset($dist_to_ancestor[$child])) {
                    $dist_to_ancestor[$child] = $next_dist;
                    $rev_queue[]              = $child;
                }
            }
        }

        if (!isset($dist_to_ancestor[$descendant])) {
            return null;
        }

        return ['dist_to_ancestor' => $dist_to_ancestor];
    }

    /**
     * Bidirectional BFS pruning seeded from multiple descendants toward a single ancestor.
     *
     * @param array<string, array<string, bool>> $graph
     * @param string[]                           $descendants
     * @param string                             $ancestor
     *
     * @return array{dist_to_ancestor: array<string, int>}|null
     */
    private function pruneMultiSubgraph(array $graph, array $descendants, string $ancestor): ?array
    {
        $visited          = [];
        $reverse_edges    = [];
        $queue            = [];
        $reached_ancestor = false;

        foreach ($descendants as $d) {
            if (!isset($visited[$d])) {
                $visited[$d] = true;
                $queue[]     = $d;
            }
        }

        $head = 0;
        while ($head < count($queue)) {
            $curr = $queue[$head++];
            if ($curr === $ancestor) {
                $reached_ancestor = true;
                continue;
            }
            if (!isset($graph[$curr])) {
                continue;
            }
            foreach ($graph[$curr] as $next => $_) {
                $next = (string) $next;
                $reverse_edges[$next][$curr] = true;
                if ($next === $ancestor) {
                    $reached_ancestor = true;
                }
                if (!isset($visited[$next])) {
                    $visited[$next] = true;
                    $queue[]        = $next;
                }
            }
        }

        if (!$reached_ancestor) {
            return null;
        }

        $dist_to_ancestor = [$ancestor => 0];
        $rev_queue        = [$ancestor];
        $head             = 0;

        while ($head < count($rev_queue)) {
            $curr = $rev_queue[$head++];
            if (!isset($reverse_edges[$curr])) {
                continue;
            }
            $next_dist = $dist_to_ancestor[$curr] + 1;
            foreach ($reverse_edges[$curr] as $child => $_) {
                $child = (string) $child;
                if (!isset($dist_to_ancestor[$child])) {
                    $dist_to_ancestor[$child] = $next_dist;
                    $rev_queue[]              = $child;
                }
            }
        }

        $any_connected = false;
        foreach ($descendants as $d) {
            if (isset($dist_to_ancestor[$d])) {
                $any_connected = true;
                break;
            }
        }

        if (!$any_connected) {
            return null;
        }

        return ['dist_to_ancestor' => $dist_to_ancestor];
    }

    /**
     * @param array<string, array<string, bool>> $adj
     * @param string                             $start
     *
     * @return array<string, bool>
     */
    private function bfsReachable(array $adj, string $start): array
    {
        $visited = [$start => true];
        $queue   = [$start];
        $head    = 0;

        while ($head < count($queue)) {
            $curr = $queue[$head++];
            if (!isset($adj[$curr])) {
                continue;
            }
            foreach ($adj[$curr] as $next => $_) {
                $next = (string) $next;
                if (!isset($visited[$next])) {
                    $visited[$next] = true;
                    $queue[]        = $next;
                }
            }
        }

        return $visited;
    }

    /**
     * Count total paths, min/max generation depth, and direct-path CoR contribution
     * (sum of 2^-g over all direct paths) in a DAG (cycle-safe).
     *
     * @param array<string, string[]> $children_of
     * @param string                  $ancestor
     * @param string                  $descendant
     *
     * @return array{total_paths: int, min_generations: int, max_generations: int, direct_cor: float}
     */
    private function computeDagPathStats(array $children_of, string $ancestor, string $descendant): array
    {
        $memo     = [];
        $visiting = [];

        $dfs = static function (string $node) use (&$dfs, &$memo, &$visiting, $children_of, $descendant): array {
            if ($node === $descendant) {
                return ['count' => 1, 'min' => 0, 'max' => 0, 'cor' => 1.0];
            }
            if (isset($memo[$node])) {
                return $memo[$node];
            }
            if (isset($visiting[$node])) {
                return ['count' => 0, 'min' => PHP_INT_MAX, 'max' => -1, 'cor' => 0.0];
            }

            $visiting[$node] = true;
            $total           = 0;
            $min_gen         = PHP_INT_MAX;
            $max_gen         = -1;
            $cor             = 0.0;

            foreach ($children_of[$node] ?? [] as $child) {
                $res = $dfs($child);
                if ($res['count'] > 0) {
                    // Cap total at a safe display bound to prevent integer overflow on pathological data.
                    $total   = $total > 1000000000 ? $total : $total + $res['count'];
                    $min_gen = min($min_gen, $res['min'] + 1);
                    $max_gen = max($max_gen, $res['max'] + 1);
                    $cor    += 0.5 * $res['cor'];
                }
            }

            unset($visiting[$node]);
            $memo[$node] = ['count' => $total, 'min' => $min_gen, 'max' => $max_gen, 'cor' => $cor];

            return $memo[$node];
        };

        $res = $dfs($ancestor);

        return [
            'total_paths'     => $res['count'],
            'min_generations' => $res['min'] === PHP_INT_MAX ? 0 : $res['min'],
            'max_generations' => max(0, $res['max']),
            'direct_cor'      => $res['cor'],
        ];
    }

    /**
     * Compute the number of direct paths passing through each intermediate
     * convergence/split node (in-degree > 1 or out-degree > 1) in O(V + E).
     *
     * @param array<string, string[]> $children_of
     * @param array<string, string[]> $parents_of
     * @param string                  $ancestor
     * @param string                  $descendant
     * @param string[]                $nodes
     *
     * @return array<string, int>
     */
    private function computeConvergenceCounts(
        array $children_of,
        array $parents_of,
        string $ancestor,
        string $descendant,
        array $nodes
    ): array {
        $cap = 1000000000;

        $count_paths = static function (array $adj, string $target) use ($cap): array {
            $memo     = [];
            $visiting = [];

            $dfs = static function (string $node) use (&$dfs, &$memo, &$visiting, $adj, $target, $cap): int {
                if ($node === $target) {
                    return 1;
                }
                if (isset($memo[$node])) {
                    return $memo[$node];
                }
                if (isset($visiting[$node])) {
                    return 0;
                }
                $visiting[$node] = true;
                $sum = 0;
                foreach ($adj[$node] ?? [] as $next) {
                    $sum += $dfs($next);
                    if ($sum > $cap) {
                        $sum = $cap;
                        break;
                    }
                }
                unset($visiting[$node]);
                $memo[$node] = $sum;
                return $sum;
            };

            return [$dfs];
        };

        [$to_descendant] = $count_paths($children_of, $descendant);
        [$to_ancestor]   = $count_paths($parents_of, $ancestor);

        $counts = [];
        foreach ($nodes as $xref) {
            if ($xref === $ancestor || $xref === $descendant) {
                continue;
            }
            $in_deg  = count($parents_of[$xref] ?? []);
            $out_deg = count($children_of[$xref] ?? []);
            if ($in_deg <= 1 && $out_deg <= 1) {
                continue;
            }
            $up   = $to_ancestor($xref);
            $down = $to_descendant($xref);
            if ($up > 0 && $down > 0) {
                $through = $up > intdiv($cap, max(1, $down)) ? $cap : $up * $down;
                if ($through > 1) {
                    $counts[$xref] = $through;
                }
            }
        }

        return $counts;
    }

    /**
     * Compute convergence/split path counts across multiple descendants.
     *
     * @param array<string, string[]> $children_of
     * @param array<string, string[]> $parents_of
     * @param string                  $ancestor
     * @param string[]                $descendants
     * @param string[]                $nodes
     *
     * @return array<string, int>
     */
    private function computeMultiConvergenceCounts(
        array $children_of,
        array $parents_of,
        string $ancestor,
        array $descendants,
        array $nodes
    ): array {
        $cap            = 1000000000;
        $descendant_set = [];
        foreach ($descendants as $d) {
            $descendant_set[$d] = true;
        }

        $memo_up     = [];
        $visiting_up = [];
        $to_ancestor = static function (string $node) use (&$to_ancestor, &$memo_up, &$visiting_up, $parents_of, $ancestor, $cap): int {
            if ($node === $ancestor) {
                return 1;
            }
            if (isset($memo_up[$node])) {
                return $memo_up[$node];
            }
            if (isset($visiting_up[$node])) {
                return 0;
            }
            $visiting_up[$node] = true;
            $sum = 0;
            foreach ($parents_of[$node] ?? [] as $p) {
                $sum += $to_ancestor($p);
                if ($sum > $cap) {
                    $sum = $cap;
                    break;
                }
            }
            unset($visiting_up[$node]);
            $memo_up[$node] = $sum;
            return $sum;
        };

        $memo_down     = [];
        $visiting_down = [];
        $to_any_desc   = static function (string $node) use (&$to_any_desc, &$memo_down, &$visiting_down, $children_of, $descendant_set, $cap): int {
            if (isset($memo_down[$node])) {
                return $memo_down[$node];
            }
            if (isset($visiting_down[$node])) {
                return 0;
            }
            $visiting_down[$node] = true;
            $sum = isset($descendant_set[$node]) ? 1 : 0;
            foreach ($children_of[$node] ?? [] as $c) {
                $sum += $to_any_desc($c);
                if ($sum > $cap) {
                    $sum = $cap;
                    break;
                }
            }
            unset($visiting_down[$node]);
            $memo_down[$node] = $sum;
            return $sum;
        };

        $counts = [];
        foreach ($nodes as $xref) {
            if ($xref === $ancestor || isset($descendant_set[$xref])) {
                continue;
            }
            $in_deg  = count($parents_of[$xref] ?? []);
            $out_deg = count($children_of[$xref] ?? []);
            if ($in_deg <= 1 && $out_deg <= 1) {
                continue;
            }
            $up   = $to_ancestor($xref);
            $down = $to_any_desc($xref);
            if ($up > 0 && $down > 0) {
                $through = $up > intdiv($cap, max(1, $down)) ? $cap : $up * $down;
                if ($through > 1) {
                    $counts[$xref] = $through;
                }
            }
        }

        return $counts;
    }

    /**
     * Enumerate up to $max_paths shortest simple directed paths from $descendant
     * upward to $ancestor in $graph, using bidirectional pruning + IDA*.
     *
     * @param array<string, array<string, bool>> $graph
     * @param string                             $descendant
     * @param string                             $ancestor
     * @param int                                $max_paths
     * @param bool                               $truncated
     *
     * @return string[][]
     */
    private function enumerateDirectPaths(
        array $graph,
        string $descendant,
        string $ancestor,
        int $max_paths,
        bool &$truncated
    ): array {
        $pruned = $this->pruneSubgraph($graph, $descendant, $ancestor);
        if ($pruned === null) {
            return [];
        }

        $dist_to_ancestor = $pruned['dist_to_ancestor'];
        $paths            = [];
        $limit            = $dist_to_ancestor[$descendant];
        $max_depth        = count($dist_to_ancestor) - 1;

        while ($limit <= $max_depth) {
            $next_limit   = PHP_INT_MAX;
            $current_path = [$descendant];
            $in_path      = [$descendant => true];

            $this->collectDirectPathsDfs(
                $graph,
                $dist_to_ancestor,
                $descendant,
                $ancestor,
                0,
                $limit,
                $max_paths,
                $current_path,
                $in_path,
                $paths,
                $truncated,
                $next_limit
            );

            if ($truncated || $next_limit === PHP_INT_MAX) {
                break;
            }
            $limit = $next_limit;
        }

        return $paths;
    }

    /**
     * @param array<string, array<string, bool>> $graph
     * @param array<string, int>                 $dist_to_ancestor
     * @param string                             $curr
     * @param string                             $ancestor
     * @param int                                $depth
     * @param int                                $limit
     * @param int                                $max_paths
     * @param string[]                           $current_path
     * @param array<string, bool>                $in_path
     * @param string[][]                         $paths
     * @param bool                               $truncated
     * @param int                                $next_limit
     */
    private function collectDirectPathsDfs(
        array $graph,
        array $dist_to_ancestor,
        string $curr,
        string $ancestor,
        int $depth,
        int $limit,
        int $max_paths,
        array &$current_path,
        array &$in_path,
        array &$paths,
        bool &$truncated,
        int &$next_limit
    ): void {
        if (!isset($graph[$curr])) {
            return;
        }

        foreach ($graph[$curr] as $next => $_) {
            $next = (string) $next;

            if ($next === $ancestor) {
                if ($depth + 1 === $limit) {
                    if (count($paths) >= $max_paths) {
                        $truncated = true;
                        return;
                    }
                    $current_path[] = $ancestor;
                    $paths[]        = $current_path;
                    array_pop($current_path);
                }
                continue;
            }

            if (isset($in_path[$next]) || !isset($dist_to_ancestor[$next])) {
                continue;
            }

            $min_total_length = $depth + 1 + $dist_to_ancestor[$next];
            if ($min_total_length > $limit) {
                if ($min_total_length < $next_limit) {
                    $next_limit = $min_total_length;
                }
                continue;
            }

            $current_path[] = $next;
            $in_path[$next] = true;

            $this->collectDirectPathsDfs(
                $graph,
                $dist_to_ancestor,
                $next,
                $ancestor,
                $depth + 1,
                $limit,
                $max_paths,
                $current_path,
                $in_path,
                $paths,
                $truncated,
                $next_limit
            );

            unset($in_path[$next]);
            array_pop($current_path);

            if ($truncated) {
                return;
            }
        }
    }
}
