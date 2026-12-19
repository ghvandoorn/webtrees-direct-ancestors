<?php

declare(strict_types=1);

namespace Ghvandoorn\Webtrees\DirectAncestors;

use Fisharebest\Webtrees\Registry;

require_once __DIR__ . '/src/DirectAncestorService.php';
require_once __DIR__ . '/src/DirectAncestorsModule.php';

return Registry::container()->get(DirectAncestorsModule::class);
