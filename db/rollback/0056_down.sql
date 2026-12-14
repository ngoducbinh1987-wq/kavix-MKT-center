-- Quay lại trước 0056: dừng phiếu duyệt kế hoạch chủ đề đang chờ. Không xóa phiếu cũ (giữ lịch sử duyệt),
-- vì vậy ràng buộc vẫn giữ giá trị 'content_plan' cho các phiếu đã có; mã cũ không tạo phiếu loại này nữa.
update kmc.approvals set status = 'rejected', decision_note = coalesce(decision_note, 'rollback 0056'), decided_at = coalesce(decided_at, now())
 where action_type = 'content_plan' and status = 'pending';
delete from kmc_meta.migrations where name = '0056_content_plan_approval.sql';
