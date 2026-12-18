<?php
/**
 * Plugin Name: KAVIX → AI Marketing Center (webhook form)
 * Description: Gửi bản sao các form CF7 "Nhận báo giá KAVIX" (483), "Đăng ký làm đại lý" (640), "Đăng ký dự án" (641), "Liên hệ" (86) sang KAVIX AI Marketing Center qua webhook có ký HMAC. Từ 0.6.0: API quản trị SEO cho A01 (đọc toàn site, sửa tiêu đề/mô tả Rank Math, chuyển hướng 301 có hoàn tác) và sự kiện đo chuyển đổi (dataLayer cho GTM + GA4 trực tiếp qua gtag từ 0.6.1).
 * Version: 0.6.2
 * Author: KAVIX
 *
 * Cấu hình: Cài đặt → KAVIX Webhook (URL + khóa bí mật, khóa lưu ở wp_options, autoload=no, không hiển thị lại).
 * Nếu wp-config.php có KAVIX_KMC_WEBHOOK_URL / KAVIX_KMC_WEBHOOK_SECRET thì hằng số được ưu tiên.
 * Chưa có khóa → plugin không gửi gì (form vẫn chạy bình thường).
 */
if (!defined('ABSPATH')) { exit; }

const KAVIX_KMC_FORMS = [
    483 => 'rfq',                // Nhận báo giá KAVIX
    640 => 'dealer_application', // Đăng ký làm đại lý
    641 => 'project',            // Đăng ký dự án
    86  => 'contact',            // Form trang Liên hệ
];

// Mã theo dõi lưu 90 ngày để gắn khách với quảng cáo: UTM + mã nhấp Google (gclid/gbraid/wbraid) + Meta (fbclid).
const KAVIX_KMC_TRACK_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'gclid', 'gbraid', 'wbraid', 'fbclid'];

const KAVIX_KMC_DEFAULT_URL = 'https://kavix-mkt-center.vercel.app/api/webhooks/website_form?org=kavix';

function kavix_kmc_url(): string {
    if (defined('KAVIX_KMC_WEBHOOK_URL')) { return (string) KAVIX_KMC_WEBHOOK_URL; }
    return (string) get_option('kavix_kmc_url', KAVIX_KMC_DEFAULT_URL);
}
function kavix_kmc_secret(): string {
    if (defined('KAVIX_KMC_WEBHOOK_SECRET')) { return (string) KAVIX_KMC_WEBHOOK_SECRET; }
    return (string) get_option('kavix_kmc_secret', '');
}

add_action('wpcf7_mail_sent', function ($form) {
    if (strlen(kavix_kmc_secret()) < 32 || stripos(kavix_kmc_url(), 'https://') !== 0) { return; }
    $id = (int) $form->id();
    if (!isset(KAVIX_KMC_FORMS[$id])) { return; }
    $sub = WPCF7_Submission::get_instance();
    if (!$sub) { return; }
    $d = $sub->get_posted_data();
    $g = function ($k) use ($d) { $v = $d[$k] ?? ''; if (is_array($v)) { $v = implode(', ', $v); } return sanitize_text_field((string) $v); };
    $type = KAVIX_KMC_FORMS[$id];

    if ($type === 'dealer_application') {
        $payload = [
            'form' => $type,
            'contact_name' => $g('dealer-name'), 'phone' => $g('dealer-phone'), 'email' => $g('dealer-email') ?: null,
            'province' => $g('dealer-location'), 'company_name' => $g('dealer-company'),
            'need' => trim($g('dealer-demand') . "\n" . sanitize_textarea_field((string) ($d['dealer-note'] ?? ''))),
        ];
    } elseif ($type === 'project') {
        // Form 641 dùng tên ô riêng (project-*); project-name là HỌ TÊN khách, project-title mới là tên công trình.
        $payload = [
            'form' => $type,
            'contact_name' => $g('project-name'), 'phone' => $g('project-phone'), 'email' => $g('project-email') ?: null,
            'province' => $g('project-location'), 'company_name' => null,
            'product_interest' => $g('project-product'),
            'need' => trim('Đối tượng: ' . $g('project-customer') . "\nCông trình: " . $g('project-title') . "\nĐịa điểm: " . $g('project-location') . "\nKhối lượng dự kiến: " . $g('project-quantity') . "\nThời gian cần hàng: " . $g('project-time') . "\n" . sanitize_textarea_field((string) ($d['project-note'] ?? ''))),
        ];
    } elseif ($type === 'contact') {
        $payload = [
            'form' => $type,
            'contact_name' => $g('your-name'), 'phone' => $g('your-phone'), 'email' => null,
            'province' => $g('dia-chi'), 'company_name' => null,
            'need' => trim('Địa chỉ: ' . $g('dia-chi') . "\n" . sanitize_textarea_field((string) ($d['noi-dung'] ?? ''))),
        ];
    } else {
        $payload = [
            'form' => $type,
            'contact_name' => $g('your-name'), 'phone' => $g('your-phone'), 'email' => $g('your-email') ?: null,
            'province' => mb_substr($g('project-name'), 0, 80), 'company_name' => null,
            'product_interest' => $g('cable-line'),
            'need' => trim('Đối tượng: ' . $g('customer-type') . "\nKhối lượng dự kiến: " . $g('estimated-length') . "\nCông trình: " . $g('project-name') . "\n" . sanitize_textarea_field((string) ($d['your-message'] ?? ''))),
        ];
    }
    // Ô đồng ý: [acceptance acceptance-consent] trong form (form 86 có từ 0.4.0). Form chưa có ô → consent=false.
    $payload['consent'] = !empty($d['acceptance-consent']);
    $payload['page_url'] = mb_substr(esc_url_raw((string) $sub->get_meta('url')), 0, 500);
    // CRM từ chối (422) nếu chữ quá dài → cắt bớt để không mất khách.
    foreach (['contact_name' => 120, 'phone' => 30, 'province' => 80, 'company_name' => 200, 'product_interest' => 300, 'need' => 2000] as $k => $max) {
        if (isset($payload[$k])) { $payload[$k] = mb_substr($payload[$k], 0, $max); }
    }
    $payload['submitted_at'] = gmdate('c');
    $payload['utm'] = [];
    foreach (KAVIX_KMC_TRACK_KEYS as $u) {
        if (!empty($_COOKIE['kavix_' . $u])) { $payload['utm'][$u] = mb_substr(sanitize_text_field(wp_unslash($_COOKIE['kavix_' . $u])), 0, 200); }
    }
    // Deterministic event id: retries of the same submission are de-duplicated by the app.
    $payload['event_id'] = 'cf7-' . $id . '-' . substr(hash('sha256', $sub->get_meta('timestamp') . '|' . $payload['phone'] . '|' . $payload['email']), 0, 32);
    kavix_kmc_send($payload, 0);
}, 20, 1);

function kavix_kmc_send(array $payload, int $attempt) {
    $body = wp_json_encode($payload, JSON_UNESCAPED_UNICODE);
    $ts = (string) time();
    $sig = 'sha256=' . hash_hmac('sha256', $ts . '.' . $body, kavix_kmc_secret());
    $res = wp_remote_post(kavix_kmc_url(), [
        'timeout' => 6, 'blocking' => true,
        'headers' => ['Content-Type' => 'application/json', 'X-KMC-Timestamp' => $ts, 'X-KMC-Signature' => $sig],
        'body' => $body,
    ]);
    $code = is_wp_error($res) ? 0 : (int) wp_remote_retrieve_response_code($res);
    update_option('kavix_kmc_last', ['at' => gmdate('c'), 'code' => $code, 'form' => $payload['form'] ?? ''], false);
    if (($code === 0 || $code >= 500 || $code === 429) && $attempt < 3) {
        // retry later with backoff; same event_id → no duplicate lead
        wp_schedule_single_event(time() + (60 * (2 ** $attempt)), 'kavix_kmc_retry', [$payload, $attempt + 1]);
    }
}
add_action('kavix_kmc_retry', 'kavix_kmc_send', 10, 2);

// Giữ mã theo dõi 90 ngày (cookie của chính kavix.vn, không chứa dữ liệu cá nhân).
// Ghi 2 lớp: PHP khi trang không lấy từ cache, và JS ở chân trang vì LiteSpeed Cache trả trang tĩnh (PHP không chạy).
add_action('init', function () {
    if (headers_sent()) { return; }
    foreach (KAVIX_KMC_TRACK_KEYS as $u) {
        if (!empty($_GET[$u])) {
            setcookie('kavix_' . $u, substr(sanitize_text_field(wp_unslash($_GET[$u])), 0, 200), [
                'expires' => time() + 90 * DAY_IN_SECONDS, 'path' => '/', 'secure' => is_ssl(), 'httponly' => false, 'samesite' => 'Lax',
            ]);
        }
    }
});

add_action('wp_footer', function () {
    $keys = wp_json_encode(KAVIX_KMC_TRACK_KEYS);
    echo "<script>(function(){try{var q=new URLSearchParams(location.search),k=" . $keys . ",s=location.protocol==='https:'?';secure':'';"
        . "for(var i=0;i<k.length;i++){var v=q.get(k[i]);if(v){document.cookie='kavix_'+k[i]+'='+encodeURIComponent(v.slice(0,200))+';max-age=7776000;path=/;samesite=lax'+s;}}}catch(e){}})();</script>\n";
}, 99);

// Meta Pixel (từ 0.5.0): PageView mọi trang + Lead khi form 483/640/641/86 gửi thành công. Mã Pixel lưu ở Cài đặt → KAVIX Webhook.
function kavix_kmc_pixel_id(): string {
    $id = (string) get_option('kavix_meta_pixel_id', '');
    return preg_match('/^\d{10,20}$/', $id) ? $id : '';
}
add_action('wp_head', function () {
    $id = kavix_kmc_pixel_id();
    if ($id === '') { return; }
    $forms = wp_json_encode(array_map('strval', array_keys(KAVIX_KMC_FORMS)));
    echo "<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');"
        . "fbq('init','" . esc_js($id) . "');fbq('track','PageView');"
        . "document.addEventListener('wpcf7mailsent',function(ev){try{var id=String(ev.detail&&ev.detail.contactFormId);if(" . $forms . ".indexOf(id)>-1){fbq('track','Lead',{content_name:'kavix-form-'+id});}}catch(e){}},false);</script>\n";
    echo '<noscript><img height="1" width="1" style="display:none" alt="" src="https://www.facebook.com/tr?id=' . esc_attr($id) . '&ev=PageView&noscript=1"/></noscript>' . "\n";
}, 5);

// ---------------------------------------------------------------- settings page (admins only)
add_action('admin_menu', function () {
    add_options_page('KAVIX Webhook', 'KAVIX Webhook', 'manage_options', 'kavix-kmc', 'kavix_kmc_settings_page');
});

function kavix_kmc_settings_page() {
    if (!current_user_can('manage_options')) { return; }
    $msg = '';
    if (isset($_POST['kavix_kmc_save']) && check_admin_referer('kavix_kmc_save')) {
        $pixel = preg_replace('/\D/', '', (string) wp_unslash($_POST['kavix_meta_pixel_id'] ?? ''));
        if ($pixel === '' || preg_match('/^\d{10,20}$/', $pixel)) { update_option('kavix_meta_pixel_id', $pixel, true); }
        $url = esc_url_raw(trim((string) wp_unslash($_POST['kavix_kmc_url'] ?? '')));
        if (stripos($url, 'https://') === 0) { update_option('kavix_kmc_url', $url, false); }
        $secret = trim((string) wp_unslash($_POST['kavix_kmc_secret'] ?? ''));
        if ($secret !== '') {
            if (strlen($secret) >= 32) { update_option('kavix_kmc_secret', $secret, false); $msg = 'Đã lưu khóa.'; }
            else { $msg = 'Khóa phải dài ít nhất 32 ký tự — chưa lưu.'; }
        } else { $msg = 'Đã lưu.'; }
    }
    $last = get_option('kavix_kmc_last');
    $has = strlen(kavix_kmc_secret()) >= 32;
    echo '<div class="wrap"><h1>KAVIX → AI Marketing Center</h1>';
    if ($msg) { echo '<div class="notice notice-info"><p>' . esc_html($msg) . '</p></div>'; }
    echo '<p>Gửi bản sao form 483 (báo giá), 640 (đại lý), 641 (dự án), 86 (liên hệ) sang hệ thống CRM nội bộ, kèm UTM và mã nhấp quảng cáo (gclid/fbclid). Không gửi gì cho khách.</p>';
    echo '<form method="post">';
    wp_nonce_field('kavix_kmc_save');
    echo '<table class="form-table"><tr><th><label for="kavix_kmc_url">URL webhook</label></th><td><input type="url" class="regular-text code" id="kavix_kmc_url" name="kavix_kmc_url" value="' . esc_attr(kavix_kmc_url()) . '"' . (defined('KAVIX_KMC_WEBHOOK_URL') ? ' disabled' : '') . '></td></tr>';
    echo '<tr><th><label for="kavix_meta_pixel_id">Mã Meta Pixel</label></th><td><input type="text" class="regular-text code" id="kavix_meta_pixel_id" name="kavix_meta_pixel_id" inputmode="numeric" value="' . esc_attr(kavix_kmc_pixel_id()) . '" placeholder="Để trống = không gắn Pixel"></td></tr>';
    echo '<tr><th><label for="kavix_kmc_secret">Khóa bí mật</label></th><td><input type="password" class="regular-text" id="kavix_kmc_secret" name="kavix_kmc_secret" autocomplete="new-password" placeholder="' . ($has ? 'Đã có khóa — để trống nếu không đổi' : 'Dán WEBHOOK_SECRET_WEBSITE_FORM') . '"' . (defined('KAVIX_KMC_WEBHOOK_SECRET') ? ' disabled' : '') . '></td></tr></table>';
    submit_button('Lưu', 'primary', 'kavix_kmc_save');
    echo '</form>';
    echo '<p>Trạng thái: ' . ($has ? 'đã có khóa' : '<strong>chưa có khóa — chưa gửi</strong>') . '.';
    if (is_array($last)) { echo ' Lần gửi gần nhất: ' . esc_html($last['at'] . ' · form ' . $last['form'] . ' · HTTP ' . $last['code']); }
    echo '</p></div>';
}

// ================================================================ 0.6.0 — API quản trị SEO cho A01 (CEO duyệt 18/12/2026: Biên tập viên + SEO)
// Quyền theo vai trò WordPress của người gọi (tài khoản kmc-ai = Editor), không thêm quyền mới. Không cài plugin, không sửa giao diện,
// không đụng người dùng/cài đặt. Mọi ghi đều trả lại giá trị cũ để KMC lưu nhật ký và hoàn tác.

const KAVIX_KMC_SEO_KEYS = ['title' => 'rank_math_title', 'description' => 'rank_math_description', 'focus_keyword' => 'rank_math_focus_keyword'];

/** Đường dẫn chuẩn hóa để so khớp chuyển hướng: chữ thường, bỏ domain và query, luôn có / đầu và / cuối. */
function kavix_kmc_norm_path(string $u): string {
    $p = (string) wp_parse_url($u, PHP_URL_PATH);
    $p = '/' . trim(strtolower(rawurldecode($p)), '/');
    return $p === '/' ? '/' : $p . '/';
}

function kavix_kmc_redirects(): array {
    $r = get_option('kavix_kmc_redirects', []);
    return is_array($r) ? $r : [];
}

/** Số liệu on-page của 1 trang/bài (chỉ đọc nội dung đã lưu, không gọi trang ngoài). */
function kavix_kmc_item(WP_Post $p): array {
    $html = (string) $p->post_content;
    // 0.6.2: trang Flatsome UX Builder viết chữ BÊN TRONG shortcode ([section][text_box]…) → chỉ bỏ thẻ shortcode, giữ chữ (strip_shortcodes xóa cả chữ → trang có nội dung bị đếm 0 chữ).
    $text = trim(preg_replace('/\s+/u', ' ', wp_strip_all_tags(preg_replace('/\[\/?[a-zA-Z0-9_-]+[^\]]*\]/u', ' ', $html))));
    preg_match_all('/<img\b[^>]*>/i', $html, $imgs);
    $noalt = 0;
    foreach ($imgs[0] as $img) { if (!preg_match('/\balt\s*=\s*"[^"]+"/i', $img)) { $noalt++; } }
    preg_match_all('/href\s*=\s*"([^"]+)"/i', $html, $links);
    $home = wp_parse_url(home_url(), PHP_URL_HOST);
    $internal = [];
    foreach ($links[1] as $h) {
        $host = wp_parse_url($h, PHP_URL_HOST);
        if (($host === null && strpos($h, '/') === 0) || $host === $home) { $internal[kavix_kmc_norm_path($h)] = true; }
    }
    $seo = [];
    foreach (KAVIX_KMC_SEO_KEYS as $k => $meta) { $seo[$k] = (string) get_post_meta($p->ID, $meta, true); }
    $robots = get_post_meta($p->ID, 'rank_math_robots', true);
    $seo['robots'] = is_array($robots) ? array_values($robots) : [];
    $seo['canonical'] = (string) get_post_meta($p->ID, 'rank_math_canonical_url', true);
    return [
        'id' => $p->ID, 'type' => $p->post_type, 'slug' => $p->post_name, 'link' => get_permalink($p),
        'title' => get_the_title($p), 'modified' => $p->post_modified_gmt, 'seo' => $seo,
        'words' => $text === '' ? 0 : count(preg_split('/\s+/u', $text)),
        'h1_in_content' => preg_match_all('/<h1\b/i', $html), 'images' => count($imgs[0]), 'images_no_alt' => $noalt,
        'internal_links' => array_keys($internal), 'is_front' => (int) get_option('page_on_front') === $p->ID,
    ];
}

add_action('rest_api_init', function () {
    $can_read = function () { return current_user_can('edit_pages'); };
    // Toàn bộ trang + bài đã đăng, kèm SEO Rank Math và chuyển hướng KMC.
    register_rest_route('kmc/v1', '/site', ['methods' => 'GET', 'permission_callback' => $can_read, 'callback' => function () {
        $posts = get_posts(['post_type' => ['page', 'post'], 'post_status' => 'publish', 'numberposts' => 500, 'orderby' => 'ID', 'order' => 'ASC']);
        return ['site' => home_url(), 'generated_at' => gmdate('c'), 'plugin' => '0.6.0', 'items' => array_map('kavix_kmc_item', $posts), 'redirects' => array_values(kavix_kmc_redirects())];
    }]);
    // Sửa tiêu đề SEO / mô tả / từ khóa chính của 1 trang. Trả về giá trị cũ để hoàn tác.
    register_rest_route('kmc/v1', '/seo/(?P<id>\d+)', ['methods' => 'POST',
        'permission_callback' => function ($r) { return current_user_can('edit_post', (int) $r['id']); },
        'callback' => function (WP_REST_Request $r) {
            $id = (int) $r['id'];
            $p = get_post($id);
            if (!$p || !in_array($p->post_type, ['page', 'post'], true)) { return new WP_Error('kmc_not_found', 'Không có trang/bài này', ['status' => 404]); }
            $before = []; $after = [];
            foreach (KAVIX_KMC_SEO_KEYS as $k => $meta) {
                if (!$r->has_param($k)) { continue; }
                $v = sanitize_text_field((string) $r->get_param($k));
                if (mb_strlen($v) > 320) { return new WP_Error('kmc_too_long', "$k quá dài", ['status' => 422]); }
                $before[$k] = (string) get_post_meta($id, $meta, true);
                if ($v === '') { delete_post_meta($id, $meta); } else { update_post_meta($id, $meta, $v); }
                $after[$k] = $v;
            }
            if (function_exists('litespeed_purge_single_post')) { litespeed_purge_single_post($id); } else { do_action('litespeed_purge_post', $id); }
            clean_post_cache($id);
            return ['id' => $id, 'before' => $before, 'after' => $after];
        }]);
    // Chuyển hướng 301 do KMC quản lý (lưu trong option, xem được ở đây; không trộn với Rank Math).
    $can_redirect = function () { return current_user_can('edit_others_pages'); };
    register_rest_route('kmc/v1', '/redirects', ['methods' => 'POST', 'permission_callback' => $can_redirect, 'callback' => function (WP_REST_Request $r) {
        $from = kavix_kmc_norm_path((string) $r->get_param('from'));
        $to_raw = esc_url_raw((string) $r->get_param('to'));
        $host = wp_parse_url($to_raw, PHP_URL_HOST);
        if ($host !== null && $host !== wp_parse_url(home_url(), PHP_URL_HOST)) { return new WP_Error('kmc_offsite', 'Chỉ chuyển hướng trong kavix.vn', ['status' => 422]); }
        $to = home_url(kavix_kmc_norm_path($to_raw));
        if ($from === '/' || $from === kavix_kmc_norm_path($to)) { return new WP_Error('kmc_bad_redirect', 'Không chuyển hướng trang chủ hoặc về chính nó', ['status' => 422]); }
        $all = kavix_kmc_redirects();
        foreach ($all as $x) {
            if ($x['from'] === kavix_kmc_norm_path($to)) { return new WP_Error('kmc_chain', 'Đích đang là nguồn của chuyển hướng khác (tạo vòng/chuỗi)', ['status' => 422]); }
        }
        $id = substr(md5($from), 0, 12);
        $prev = $all[$id] ?? null;
        $all[$id] = ['id' => $id, 'from' => $from, 'to' => $to, 'code' => 301, 'created' => gmdate('c'), 'by' => wp_get_current_user()->user_login];
        update_option('kavix_kmc_redirects', $all, true);
        do_action('litespeed_purge_all');
        return ['redirect' => $all[$id], 'before' => $prev];
    }]);
    register_rest_route('kmc/v1', '/redirects/(?P<id>[a-f0-9]{12})', ['methods' => 'DELETE', 'permission_callback' => $can_redirect, 'callback' => function (WP_REST_Request $r) {
        $all = kavix_kmc_redirects();
        $id = (string) $r['id'];
        if (!isset($all[$id])) { return new WP_Error('kmc_not_found', 'Không có chuyển hướng này', ['status' => 404]); }
        $gone = $all[$id];
        unset($all[$id]);
        update_option('kavix_kmc_redirects', $all, true);
        do_action('litespeed_purge_all');
        return ['deleted' => $gone];
    }]);
});

add_action('template_redirect', function () {
    $all = kavix_kmc_redirects();
    if (!$all || is_admin()) { return; }
    $path = kavix_kmc_norm_path((string) ($_SERVER['REQUEST_URI'] ?? '/'));
    $hit = $all[substr(md5($path), 0, 12)] ?? null;
    if ($hit && $hit['from'] === $path) { wp_safe_redirect($hit['to'], 301, 'KAVIX KMC'); exit; }
}, 1);

// Đo chuyển đổi: gửi form thành công, bấm gọi, bấm Zalo.
// - dataLayer: kavix_lead / kavix_contact (nếu sau này có quyền GTM thì dùng trigger Custom Event; KHÔNG thêm thẻ GA4 cho 2 sự kiện này trong GTM, sẽ đếm trùng).
// - GA4 trực tiếp (0.6.1, 18/12/2026): gtag('event','generate_lead'|'contact') — Google tag trong GTM của kavix.vn xử lý lệnh gtag
//   (đã thử trên trang thật: lệnh gtag tới G-51SKK4097V). generate_lead và contact được đánh dấu "sự kiện quan trọng" trong GA4.
add_action('wp_footer', function () {
    $forms = wp_json_encode(array_map('strval', array_keys(KAVIX_KMC_FORMS)));
    echo "<script>(function(){var d=window.dataLayer=window.dataLayer||[];function g(n,p){try{if(typeof window.gtag==='function'){window.gtag('event',n,p);}}catch(e){}}"
        . "document.addEventListener('wpcf7mailsent',function(ev){try{var id=String(ev.detail&&ev.detail.contactFormId);if(" . $forms . ".indexOf(id)>-1){d.push({event:'kavix_lead',kavix_form_id:id,kavix_page:location.pathname});g('generate_lead',{form_id:id,page_path:location.pathname});}}catch(e){}},false);"
        . "document.addEventListener('click',function(ev){try{var a=ev.target.closest&&ev.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href')||'';"
        . "var k=h.indexOf('tel:')===0?'phone':(/zalo\\.me|chat\\.zalo/i.test(h)?'zalo':'');if(k){d.push({event:'kavix_contact',kavix_channel:k,kavix_page:location.pathname});g('contact',{method:k,page_path:location.pathname});}}catch(e){}},true);})();</script>\n";
}, 98);
