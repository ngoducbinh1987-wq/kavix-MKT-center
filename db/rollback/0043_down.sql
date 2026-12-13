-- Rollback 0043: bỏ bảng sự kiện SOP (chỉ là hàng chờ giao, không phải dữ liệu nghiệp vụ).
drop table if exists kmc.v4_events;
