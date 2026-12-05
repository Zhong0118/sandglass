export function projectDateError(startDate: string, deadline: string | null) {
  if (!startDate) return '请填写项目起始日';
  if (deadline && deadline < startDate) return '项目截止日期须等于或晚于起始日';
  return null;
}
