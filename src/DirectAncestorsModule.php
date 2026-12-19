<?php

declare(strict_types=1);

namespace Ghvandoorn\Webtrees\DirectAncestors;

use Fisharebest\Webtrees\Auth;
use Fisharebest\Webtrees\Contracts\UserInterface;
use Fisharebest\Webtrees\I18N;
use Fisharebest\Webtrees\Individual;
use Fisharebest\Webtrees\Menu;
use Fisharebest\Webtrees\Module\AbstractModule;
use Fisharebest\Webtrees\Module\ModuleChartInterface;
use Fisharebest\Webtrees\Module\ModuleChartTrait;
use Fisharebest\Webtrees\Module\ModuleCustomInterface;
use Fisharebest\Webtrees\Module\ModuleCustomTrait;
use Fisharebest\Webtrees\Registry;
use Fisharebest\Webtrees\Services\RelationshipService;
use Fisharebest\Webtrees\Tree;
use Fisharebest\Webtrees\Validator;
use Fisharebest\Webtrees\View;
use Fig\Http\Message\RequestMethodInterface;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

use function array_key_exists;
use function max;
use function min;
use function redirect;
use function route;
use function view;

class DirectAncestorsModule extends AbstractModule implements
    ModuleCustomInterface,
    ModuleChartInterface,
    RequestHandlerInterface
{
    use ModuleCustomTrait;
    use ModuleChartTrait;

    protected const ROUTE_URL = '/tree/{tree}/direct-ancestors/{xref}';

    public const VIEW_DIAGRAM = 'diagram';
    public const VIEW_LIST    = 'list';

    public const DIR_DOWN  = 'DOWN';
    public const DIR_UP    = 'UP';
    public const DIR_RIGHT = 'RIGHT';

    public const ALIGN_DESCENDANT = 'descendant';
    public const ALIGN_ANCESTOR   = 'ancestor';
    public const ALIGN_COMPACT    = 'compact';

    public const DEFAULT_MAX_PATHS = 100;
    public const MAX_ALLOWED_PATHS = 500;

    private RelationshipService $relationship_service;
    private DirectAncestorService $direct_ancestor_service;

    public function __construct(RelationshipService $relationship_service)
    {
        $this->relationship_service    = $relationship_service;
        $this->direct_ancestor_service = new DirectAncestorService();
    }

    public function boot(): void
    {
        View::registerNamespace($this->name(), $this->resourcesFolder() . 'views/');

        Registry::routeFactory()->routeMap()
            ->get(self::class, self::ROUTE_URL, $this)
            ->allows(RequestMethodInterface::METHOD_POST);
    }

    public function title(): string
    {
        return I18N::translate('Direct ancestor paths');
    }

    public function description(): string
    {
        return I18N::translate('Display all direct ancestor/descendant paths between two individuals as a merged diagram or path list.');
    }

    public function customModuleAuthorName(): string
    {
        return 'Gerrit van Doorn';
    }

    public function customModuleVersion(): string
    {
        return '0.1.0';
    }

    public function customModuleSupportUrl(): string
    {
        return 'https://github.com/ghvandoorn/webtrees-direct-ancestors/issues';
    }

    public function resourcesFolder(): string
    {
        return dirname(__DIR__) . '/resources/';
    }

    public function chartMenuClass(): string
    {
        return 'menu-chart-relationship';
    }

    public function chartBoxMenu(Individual $individual): ?Menu
    {
        return $this->chartMenu($individual);
    }

    /**
     * @param Individual           $individual
     * @param array<string, mixed> $parameters
     *
     * @return string
     */
    public function chartUrl(Individual $individual, array $parameters = []): string
    {
        return route(self::class, [
            'tree' => $individual->tree()->name(),
            'xref' => $individual->xref(),
        ] + $parameters);
    }

    public function chartMenu(Individual $individual): Menu
    {
        $my_xref = $individual->tree()->getUserPreference(Auth::user(), UserInterface::PREF_TREE_ACCOUNT_XREF);

        if ($my_xref !== '' && $my_xref !== $individual->xref()) {
            $my_record = Registry::individualFactory()->make($my_xref, $individual->tree());

            if ($my_record instanceof Individual) {
                return new Menu(
                    $this->title(),
                    $this->chartUrl($my_record, ['xref2' => $individual->xref()]),
                    $this->chartMenuClass(),
                    $this->chartUrlAttributes()
                );
            }
        }

        return new Menu(
            $this->title(),
            $this->chartUrl($individual),
            $this->chartMenuClass(),
            $this->chartUrlAttributes()
        );
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $tree = Validator::attributes($request)->tree();
        $user = Validator::attributes($request)->user();
        $xref = Validator::attributes($request)->isXref()->string('xref');

        Auth::checkComponentAccess($this, ModuleChartInterface::class, $tree, $user);

        if ($request->getMethod() === RequestMethodInterface::METHOD_POST) {
            $post_xref      = Validator::parsedBody($request)->isXref()->string('xref', $xref);
            $post_xref2     = Validator::parsedBody($request)->string('xref2', '');
            $post_view      = $this->normalizeView(Validator::parsedBody($request)->string('view', self::VIEW_DIAGRAM));
            $post_direction = $this->normalizeDirection(Validator::parsedBody($request)->string('direction', self::DIR_DOWN));
            $post_alignment = $this->normalizeAlignment(Validator::parsedBody($request)->string('alignment', self::ALIGN_DESCENDANT));
            $post_spouses   = Validator::parsedBody($request)->boolean('spouses', false);
            $post_max_paths = $this->normalizeMaxPaths(Validator::parsedBody($request)->integer('max_paths', self::DEFAULT_MAX_PATHS));

            $params = [
                'tree'      => $tree->name(),
                'xref'      => $post_xref,
                'view'      => $post_view,
                'direction' => $post_direction,
                'alignment' => $post_alignment,
                'spouses'   => $post_spouses ? '1' : '0',
                'max_paths' => $post_max_paths,
            ];

            if ($post_xref2 !== '') {
                $params['xref2'] = $post_xref2;
            }

            return redirect(route(self::class, $params));
        }

        $xref2     = Validator::queryParams($request)->string('xref2', '');
        $view_mode = $this->normalizeView(Validator::queryParams($request)->string('view', self::VIEW_DIAGRAM));
        $direction = $this->normalizeDirection(Validator::queryParams($request)->string('direction', self::DIR_DOWN));
        $alignment = $this->normalizeAlignment(Validator::queryParams($request)->string('alignment', self::ALIGN_DESCENDANT));
        $spouses   = Validator::queryParams($request)->boolean('spouses', false);
        $max_paths = $this->normalizeMaxPaths(Validator::queryParams($request)->integer('max_paths', self::DEFAULT_MAX_PATHS));
        $ajax      = Validator::queryParams($request)->boolean('ajax', false);

        $individual1 = Registry::individualFactory()->make($xref, $tree);
        $individual2 = $xref2 !== '' ? Registry::individualFactory()->make($xref2, $tree) : null;

        if ($individual1 instanceof Individual) {
            $individual1 = Auth::checkIndividualAccess($individual1, false, true);
        }

        if ($individual2 instanceof Individual) {
            $individual2 = Auth::checkIndividualAccess($individual2, false, true);
        }

        if ($individual1 instanceof Individual && $individual2 instanceof Individual) {
            if ($ajax) {
                $this->layout = 'layouts/ajax';

                if ($view_mode === self::VIEW_LIST) {
                    $result = $this->direct_ancestor_service->findDirectPaths($individual1, $individual2, $max_paths);

                    return $this->viewResponse($this->name() . '::paths', [
                        'direction'            => $direction,
                        'individual1'          => $individual1,
                        'individual2'          => $individual2,
                        'max_paths'            => $max_paths,
                        'relationship_service' => $this->relationship_service,
                        'result'               => $result,
                        'spouses'              => $spouses,
                        'tree'                 => $tree,
                    ]);
                }

                $subgraph = $this->direct_ancestor_service->buildDirectSubgraph($individual1, $individual2, $spouses);

                return $this->viewResponse($this->name() . '::diagram', [
                    'alignment'   => $alignment,
                    'direction'   => $direction,
                    'individual1' => $individual1,
                    'individual2' => $individual2,
                    'module'      => $this,
                    'spouses'     => $spouses,
                    'subgraph'    => $subgraph,
                    'tree'        => $tree,
                ]);
            }

            $title = I18N::translate(
                'Direct ancestor paths between %1$s and %2$s',
                $individual1->fullName(),
                $individual2->fullName()
            );

            $ajax_url = $this->chartUrl($individual1, [
                'ajax'      => '1',
                'alignment' => $alignment,
                'direction' => $direction,
                'max_paths' => $max_paths,
                'spouses'   => $spouses ? '1' : '0',
                'view'      => $view_mode,
                'xref2'     => $individual2->xref(),
            ]);
        } else {
            $title    = $this->title();
            $ajax_url = '';
        }

        return $this->viewResponse($this->name() . '::page', [
            'ajax_url'          => $ajax_url,
            'alignment'         => $alignment,
            'alignment_options' => $this->alignmentOptions(),
            'direction'         => $direction,
            'direction_options' => $this->directionOptions(),
            'individual1'       => $individual1,
            'individual2'       => $individual2,
            'max_paths'         => $max_paths,
            'module'            => $this,
            'spouses'           => $spouses,
            'title'             => $title,
            'tree'              => $tree,
            'view_mode'         => $view_mode,
            'view_options'      => $this->viewOptions(),
        ]);
    }

    /**
     * @return array<string, string>
     */
    private function viewOptions(): array
    {
        return [
            self::VIEW_DIAGRAM => I18N::translate('Merged diagram'),
            self::VIEW_LIST    => I18N::translate('Path list'),
        ];
    }

    /**
     * @return array<string, string>
     */
    private function directionOptions(): array
    {
        return [
            self::DIR_DOWN  => I18N::translate('Ancestor at top'),
            self::DIR_UP    => I18N::translate('Descendant at top'),
            self::DIR_RIGHT => I18N::translate('Ancestor on left'),
        ];
    }

    /**
     * @return array<string, string>
     */
    private function alignmentOptions(): array
    {
        return [
            self::ALIGN_DESCENDANT => I18N::translate('Align generations from descendant'),
            self::ALIGN_ANCESTOR   => I18N::translate('Align generations from ancestor'),
            self::ALIGN_COMPACT    => I18N::translate('Compact (minimize line length)'),
        ];
    }

    private function normalizeView(string $view): string
    {
        return array_key_exists($view, $this->viewOptions()) ? $view : self::VIEW_DIAGRAM;
    }

    private function normalizeDirection(string $direction): string
    {
        return array_key_exists($direction, $this->directionOptions()) ? $direction : self::DIR_DOWN;
    }

    private function normalizeAlignment(string $alignment): string
    {
        return array_key_exists($alignment, $this->alignmentOptions()) ? $alignment : self::ALIGN_DESCENDANT;
    }

    private function normalizeMaxPaths(int $max_paths): int
    {
        return max(1, min(self::MAX_ALLOWED_PATHS, $max_paths));
    }
}
