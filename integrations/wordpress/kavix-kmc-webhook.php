<?php
/**
 * Plugin Name: KAVIX → AI Marketing Center (webhook form)
 * Description: Gửi bản sao các form CF7 "Nhận báo giá KAVIX" (483), "Đăng ký làm đại lý" (640), "Đăng ký dự án" (641), "Liên hệ" (86) sang KAVIX AI Marketing Center qua webhook có ký HMAC. Không thay đổi form, không gửi gì cho khách.
 * Version: 0.5.0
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
