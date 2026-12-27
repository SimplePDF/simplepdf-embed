<?php
// Prints the plugin's inline script as JSON, with AI assistants on and off, for inline-script-test.mjs.

require __DIR__ . '/wordpress-stubs.php';
require __DIR__ . '/../svn/trunk/simplepdf-embed.php';

$options['simplepdf_company_identifier'] = 'acme';
$ai_on = simplepdf_get_inline_script();

$options['simplepdf_webmcp'] = 'off';
echo json_encode(array('aiOn' => $ai_on, 'aiOff' => simplepdf_get_inline_script()));
