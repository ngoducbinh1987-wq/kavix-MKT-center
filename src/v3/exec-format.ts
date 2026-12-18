/* Định dạng ngày giờ cho Tổng quan điều hành — module thuần (dùng được cả ở client), không import server. */
/** "dd/mm" theo giờ Việt Nam (Intl vi-VN chỉ ngày-tháng cho ra "dd-mm", không quen mắt). */
export function vnDayMonth(d: Date | string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}`;
}
/** "HH:mm dd/mm" theo giờ Việt Nam. */
export function vnTimeDayMonth(d: Date | string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ${p.day}/${p.month}`;
}
