-- Rollback 0062: bỏ bảng mô hình giá (dữ liệu tham số/kết quả mất; sao lưu trước nếu cần).
drop table if exists kmc.pricing_model_runs;
drop table if exists kmc.pricing_model_params;
