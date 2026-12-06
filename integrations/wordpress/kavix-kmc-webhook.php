<?php
/**
 * Plugin Name: KAVIX → AI Marketing Center (webhook form)
 * Description: Gửi bản sao các form CF7 "Nhận báo giá KAVIX" (483), "Đăng ký làm đại lý" (640), "Đăng ký dự án" (641) sang KAVIX AI Marketing Center qua webhook có ký HMAC. Không thay đổi form, không gửi gì cho khách.
 * Version: 0.1.0
 * Author: KAVIX
 *
 * CHƯA CÀI LÊN kavix.vn — cần CEO/Admin website duyệt (thay đổi production). Cài lên staging trước.
 * Cấu hình trong wp-config.php (không lưu trong DB, không commit):
 *   define('KAVIX_KMC_WEBHOOK_URL', 'https://<app>/api/webhooks/website_form?org=kavix');
 *   define('KAVIX_KMC_WEBHOOK_SECRET', '<cùng giá trị WEBHOOK_SECRET_WEBSITE_FORM trên app>');
 */
if (!defined('ABSPATH')) { exit; }

const KAVIX_KMC_FORMS = [
    483 => 'rfq',                // Nhận báo giá KAVIX
    640 => 'dealer_application', // Đăng ký làm đại lý
    641 => 'project',            // Đăng ký dự án
];

add_action('wpcf7_mail_sent', function ($form) {
    if (!defined('KAVIX_KMC_WEBHOOK_URL') || !defined('KAVIX_KMC_WEBHOOK_SECRET')) { return; }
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
    } else {
        $payload = [
            'form' => $type,
            'contact_name' => $g('your-name'), 'phone' => $g('your-phone'), 'email' => $g('your-email') ?: null,
            'province' => mb_substr($g('project-name'), 0, 80), 'company_name' => null,
            'product_interest' => $g('cable-line'),
            'need' => trim('Đối tượng: ' . $g('customer-type') . "\nKhối lượng dự kiến: " . $g('estimated-length') . "\nCông trình: " . $g('project-name') . "\n" . sanitize_textarea_field((string) ($d['your-message'] ?? ''))),
        ];
    }
    // Các form hiện CHƯA có ô đồng ý xử lý dữ liệu → consent=false. Thêm [acceptance] vào form để có consent rõ ràng.
    $payload['consent'] = !empty($d['acceptance-consent']);
    $payload['page_url'] = esc_url_raw((string) $sub->get_meta('url'));
    $payload['submitted_at'] = gmdate('c');
    $payload['utm'] = [];
    foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as $u) {
        if (!empty($_COOKIE['kavix_' . $u])) { $payload['utm'][$u] = sanitize_text_field(wp_unslash($_COOKIE['kavix_' . $u])); }
    }
    // Deterministic event id: retries of the same submission are de-duplicated by the app.
    $payload['event_id'] = 'cf7-' . $id . '-' . substr(hash('sha256', $sub->get_meta('timestamp') . '|' . $payload['phone'] . '|' . $payload['email']), 0, 32);
    kavix_kmc_send($payload, 0);
}, 20, 1);

function kavix_kmc_send(array $payload, int $attempt) {
    $body = wp_json_encode($payload, JSON_UNESCAPED_UNICODE);
    $ts = (string) time();
    $sig = 'sha256=' . hash_hmac('sha256', $ts . '.' . $body, KAVIX_KMC_WEBHOOK_SECRET);
    $res = wp_remote_post(KAVIX_KMC_WEBHOOK_URL, [
        'timeout' => 6, 'blocking' => true,
        'headers' => ['Content-Type' => 'application/json', 'X-KMC-Timestamp' => $ts, 'X-KMC-Signature' => $sig],
        'body' => $body,
    ]);
    $code = is_wp_error($res) ? 0 : (int) wp_remote_retrieve_response_code($res);
    if (($code === 0 || $code >= 500 || $code === 429) && $attempt < 3) {
        // retry later with backoff; same event_id → no duplicate lead
        wp_schedule_single_event(time() + (60 * (2 ** $attempt)), 'kavix_kmc_retry', [$payload, $attempt + 1]);
    }
}
add_action('kavix_kmc_retry', 'kavix_kmc_send', 10, 2);

// Keep UTM parameters for 30 days so the lead can be attributed (first-party cookie, no personal data).
add_action('init', function () {
    foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as $u) {
        if (!empty($_GET[$u]) && !headers_sent()) {
            setcookie('kavix_' . $u, substr(sanitize_text_field(wp_unslash($_GET[$u])), 0, 100), time() + 30 * DAY_IN_SECONDS, COOKIEPATH ?: '/', '', is_ssl(), true);
        }
    }
});
