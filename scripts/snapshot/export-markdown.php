<?php
// SELECT only. MySQL here runs with ANSI_QUOTES, so SQL strings must use single quotes.
global $wpdb;
$rows = $wpdb->get_results("SELECT p.ID, p.post_type, p.post_status, p.post_modified_gmt, p.post_content_filtered FROM {$wpdb->posts} p JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = '_wpcom_is_markdown' WHERE p.post_type IN ('post','page') AND p.post_status IN ('publish','draft','pending','private','future') ORDER BY p.ID");
if ($wpdb->last_error) { fwrite(STDERR, $wpdb->last_error); exit(1); }
$out = [];
foreach ($rows as $r) {
  $out[(string) $r->ID] = ['type' => $r->post_type, 'status' => $r->post_status, 'modified_gmt' => $r->post_modified_gmt, 'markdown' => $r->post_content_filtered];
}
echo json_encode(['exported_at' => gmdate('c'), 'source' => 'wp_posts.post_content_filtered where _wpcom_is_markdown', 'items' => (object) $out], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), "\n";
