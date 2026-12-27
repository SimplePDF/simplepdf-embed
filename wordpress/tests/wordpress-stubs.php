<?php
// The WordPress functions the plugin calls when a test loads it outside WordPress. A test sets $options.

define('ABSPATH', __DIR__);

$options = array();

function get_option($name, $default_value = false) {
    global $options;
    return array_key_exists($name, $options) ? $options[$name] : $default_value;
}

function esc_attr($value) {
    return htmlspecialchars($value, ENT_QUOTES);
}

function esc_js($value) {
    return addslashes($value);
}

function add_action() {}
function add_filter() {}
