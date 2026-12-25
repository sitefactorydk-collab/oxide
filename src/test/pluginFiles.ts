// One small, valid plugin of each kind the Plugin Creator makes, as its instructions ask for.

export const wpFiles = (): Record<string, string> => ({
  "event-list.php": `<?php
/**
 * Plugin Name: Event List
 * Description: Shows the coming events.
 * Version: 1.2.0
 * Requires at least: 6.8
 * Requires PHP: 7.4
 * License: GPL-2.0-or-later
 * Text Domain: event-list
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
define( 'EVENT_LIST_VERSION', '1.2.0' );
define( 'EVENT_LIST_DIR', plugin_dir_path( __FILE__ ) );
require_once EVENT_LIST_DIR . 'includes/class-event-list-shortcode.php';
add_action( 'init', array( 'Event_List_Shortcode', 'register' ) );
add_action( 'init', function () { register_block_type( EVENT_LIST_DIR . 'blocks/events' ); } );
`,
  "includes/class-event-list-shortcode.php": `<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
class Event_List_Shortcode {
	public static function register() {
		add_shortcode( 'event_list', array( __CLASS__, 'render' ) );
	}
	public static function render() {
		return '<ul class="event-list"></ul>';
	}
}
`,
  "blocks/events/block.json": `{
  "apiVersion": 3,
  "name": "event-list/events",
  "version": "1.2.0",
  "title": "Events",
  "editorScript": "file:./editor.js",
  "render": "file:./render.php"
}
`,
  "blocks/events/editor.js":
    "( function ( wp ) { wp.blocks.registerBlockType( 'event-list/events', {} ); } )( window.wp );\n",
  "blocks/events/editor.asset.php":
    "<?php return array( 'dependencies' => array( 'wp-blocks' ), 'version' => '1.2.0' );\n",
  "blocks/events/render.php": `<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?>
<div <?php echo get_block_wrapper_attributes(); ?>></div>
`,
  "readme.txt": "=== Event List ===\nStable tag: 1.2.0\nTested up to: 7.2\n",
});

const JEXEC = "\\defined('_JEXEC') or die;";

export const joomlaPluginFiles = (group = "content", element = "price"): Record<string, string> => {
  const P = element.charAt(0).toUpperCase() + element.slice(1);
  const G = group.charAt(0).toUpperCase() + group.slice(1);
  const key = `PLG_${group}_${element}`.toUpperCase();
  return {
    [`${element}.xml`]: `<?xml version="1.0" encoding="UTF-8"?>
<extension type="plugin" group="${group}" method="upgrade">
	<name>${key}</name>
	<version>1.0.0</version>
	<description>${key}_XML_DESCRIPTION</description>
	<namespace path="src">Acme\\Plugin\\${G}\\${P}</namespace>
	<files>
		<folder plugin="${element}">services</folder>
		<folder>src</folder>
		<folder>language</folder>
	</files>
	<media destination="plg_${group}_${element}" folder="media">
		<folder>css</folder>
	</media>
</extension>
`,
    "services/provider.php": `<?php
${JEXEC}
use Acme\\Plugin\\${G}\\${P}\\Extension\\${P};
use Joomla\\CMS\\Extension\\PluginInterface;
use Joomla\\CMS\\Plugin\\PluginHelper;
use Joomla\\DI\\Container;
use Joomla\\DI\\ServiceProviderInterface;
return new class () implements ServiceProviderInterface {
    public function register(Container $container): void
    {
        $container->set(PluginInterface::class, fn () => new ${P}((array) PluginHelper::getPlugin('${group}', '${element}')));
    }
};
`,
    [`src/Extension/${P}.php`]: `<?php
namespace Acme\\Plugin\\${G}\\${P}\\Extension;
use Joomla\\CMS\\Plugin\\CMSPlugin;
use Joomla\\Event\\SubscriberInterface;
${JEXEC}
final class ${P} extends CMSPlugin implements SubscriberInterface
{
    public static function getSubscribedEvents(): array
    {
        return ['onContentPrepare' => 'onContentPrepare'];
    }
}
`,
    [`language/en-GB/plg_${group}_${element}.ini`]: `${key}="${G} - Price tag"\n`,
    [`language/en-GB/plg_${group}_${element}.sys.ini`]: `${key}="${G} - Price tag"\n${key}_XML_DESCRIPTION="Shows prices."\n`,
    "media/css/style.css": `.${element}__tag { color: red; }\n`,
  };
};

export const joomlaModuleFiles = (): Record<string, string> => ({
  "mod_hours.xml": `<?xml version="1.0" encoding="UTF-8"?>
<extension type="module" client="site" method="upgrade">
	<name>MOD_HOURS</name>
	<version>2.0.0</version>
	<description>MOD_HOURS_XML_DESCRIPTION</description>
	<namespace path="src">Acme\\Module\\Hours</namespace>
	<files>
		<folder module="mod_hours">services</folder>
		<folder>src</folder>
		<folder>tmpl</folder>
		<folder>language</folder>
	</files>
</extension>
`,
  "services/provider.php": `<?php
${JEXEC}
return new class () implements ServiceProviderInterface {
    public function register(Container $container): void
    {
        $container->registerServiceProvider(new ModuleDispatcherFactory('\\\\Acme\\\\Module\\\\Hours'));
        $container->registerServiceProvider(new HelperFactory('\\\\Acme\\\\Module\\\\Hours\\\\Site\\\\Helper'));
        $container->registerServiceProvider(new Module());
    }
};
`,
  "src/Dispatcher/Dispatcher.php": `<?php
namespace Acme\\Module\\Hours\\Site\\Dispatcher;
use Joomla\\CMS\\Dispatcher\\AbstractModuleDispatcher;
${JEXEC}
class Dispatcher extends AbstractModuleDispatcher
{
}
`,
  "src/Helper/HoursHelper.php": `<?php
namespace Acme\\Module\\Hours\\Site\\Helper;
${JEXEC}
class HoursHelper
{
}
`,
  "tmpl/default.php": `<?php
${JEXEC}
?>
<div class="mod-hours"></div>
`,
  "language/en-GB/mod_hours.ini": 'MOD_HOURS="Opening hours"\n',
  "language/en-GB/mod_hours.sys.ini":
    'MOD_HOURS="Opening hours"\nMOD_HOURS_XML_DESCRIPTION="When we are open."\n',
});

export const drupalFiles = (): Record<string, string> => ({
  "event_list.info.yml": `name: 'Event list'
type: module
description: 'Shows the coming events.'
package: Custom
core_version_requirement: ^11.3 || ^12
version: '1.0.0'
configure: event_list.settings
dependencies:
  - drupal:node
`,
  "event_list.routing.yml": `event_list.settings:
  path: '/admin/config/content/event-list'
  defaults:
    _form: '\\Drupal\\event_list\\Form\\SettingsForm'
    _title: 'Event list'
  requirements:
    _permission: 'administer site configuration'
`,
  "event_list.libraries.yml": `list:
  css:
    component:
      css/event-list.css: {}
  dependencies:
    - core/drupal
`,
  "event_list.install": `<?php

/**
 * Implements hook_uninstall().
 */
function event_list_uninstall(): void {
}
`,
  "css/event-list.css": ".event-list__item { margin: 0; }\n",
  "config/install/event_list.settings.yml": "count: 5\n",
  "config/schema/event_list.schema.yml":
    "event_list.settings:\n  type: config_object\n  label: 'Event list'\n  mapping:\n    count:\n      type: integer\n      label: 'Count'\n",
  "src/Form/SettingsForm.php": `<?php

declare(strict_types=1);

namespace Drupal\\event_list\\Form;

use Drupal\\Core\\Form\\ConfigFormBase;

/**
 * The settings.
 */
final class SettingsForm extends ConfigFormBase {
}
`,
  "src/Hook/EventListHooks.php": `<?php

declare(strict_types=1);

namespace Drupal\\event_list\\Hook;

use Drupal\\Core\\Hook\\Attribute\\Hook;

/**
 * The hooks.
 */
final class EventListHooks {

  #[Hook('theme')]
  public function theme(): array {
    return ['event_list_items' => ['variables' => ['items' => []]]];
  }

}
`,
});
