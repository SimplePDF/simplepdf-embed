<?php
// The script's own tag carries the site's settings: an optimization plugin that defers the script runs the
// inline setConfig before it, and without the attributes the editor opens outside the site's account.
//   php wordpress/tests/script-attributes-test.php

define('ABSPATH', __DIR__);

$options = array();

function get_option($name, $default_value = false) {
    global $options;
    return array_key_exists($name, $options) ? $options[$name] : $default_value;
}

function esc_attr($value) {
    return htmlspecialchars($value, ENT_QUOTES);
}

function add_action() {}
function add_filter() {}

require __DIR__ . '/../svn/trunk/simplepdf-embed.php';

$failures = array();
$check_count = 0;
$check = function ($label, $actual, $expected) use (&$failures, &$check_count) {
    $check_count++;
    if ( $actual !== $expected ) {
        $failures[] = "{$label}\n    expected: {$expected}\n    actual:   {$actual}";
    }
};
$handle = 'simplepdf-web-embed-pdf';
$tag = '<script src="/build/web-embed-pdf.js?ver=1.12.0" id="simplepdf-web-embed-pdf-js"></script>';

$check('no account: the plugin\'s own identifier', simplepdf_add_script_attributes($tag, $handle),
    '<script companyIdentifier="wordpress" src="/build/web-embed-pdf.js?ver=1.12.0" id="simplepdf-web-embed-pdf-js"></script>');

$options['simplepdf_company_identifier'] = 'acme';
$check('the site\'s account', simplepdf_add_script_attributes($tag, $handle),
    '<script companyIdentifier="acme" src="/build/web-embed-pdf.js?ver=1.12.0" id="simplepdf-web-embed-pdf-js"></script>');
$check('single quotes and a defer attribute', simplepdf_add_script_attributes("<script defer src='/build/web-embed-pdf.js'></script>", $handle),
    "<script defer companyIdentifier=\"acme\" src='/build/web-embed-pdf.js'></script>");

$inline_before = '<script>var other = { src: "web-embed-pdf.js" };</script>';
$inline_after = '<script id="after">window.simplePDF;</script>';
$check('inline scripts attached to the tag stay as they are', simplepdf_add_script_attributes($inline_before . $tag . $inline_after, $handle),
    $inline_before . '<script companyIdentifier="acme" src="/build/web-embed-pdf.js?ver=1.12.0" id="simplepdf-web-embed-pdf-js"></script>' . $inline_after);
$check('another script stays as it is', simplepdf_add_script_attributes($tag, 'other-script'), $tag);

$options['simplepdf_webmcp'] = 'off';
$check('AI assistants off', simplepdf_add_script_attributes($tag, $handle),
    '<script companyIdentifier="acme" webmcp="false" src="/build/web-embed-pdf.js?ver=1.12.0" id="simplepdf-web-embed-pdf-js"></script>');

if ( ! empty($failures) ) {
    fwrite(STDERR, "FAILED:\n  " . implode("\n  ", $failures) . "\n");
    exit(1);
}
echo "script-attributes: {$check_count} checks passed\n";
