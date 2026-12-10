/**
 * Nhãn đa ngữ cho sơ đồ kho. Dữ liệu lưu 2 kiểu:
 *  - khu: { name, nameEn, nameZh }
 *  - nhóm hàng: { vi, en, zh }
 * Hàm này đọc đúng theo ngôn ngữ đang chọn, thiếu thì lùi về tiếng Việt.
 */
const pick = (item, lang) => {
  if (lang === 'en') return item.en ?? item.nameEn;
  if (lang === 'zh') return item.zh ?? item.nameZh;
  return item.vi ?? item.name;
};

export const warehouseLabel = (item, lang) => {
  if (!item) return '';
  if (typeof item === 'string') return item;
  return pick(item, lang) || item.vi || item.name || item.en || item.nameEn || '';
};

/** "Vải thường · Vải bo" theo ngôn ngữ đang chọn. */
export const materialsText = (rack, lang) =>
  (rack?.materials ?? []).map((item) => warehouseLabel(item, lang)).join(' · ');

/** Bảng màu hay dùng khi xếp hàng lên kệ — chỉ lưu mã màu, hiển thị đổi theo ngôn ngữ. */
export const SLOT_COLORS = [
  { key: 'white', hex: '#ffffff' },
  { key: 'cream', hex: '#f2e7d0' },
  { key: 'gray', hex: '#b9bec6' },
  { key: 'black', hex: '#33343a' },
  { key: 'red', hex: '#d9534f' },
  { key: 'pink', hex: '#ec7fa9' },
  { key: 'orange', hex: '#ef8f3c' },
  { key: 'yellow', hex: '#e5c02f' },
  { key: 'green', hex: '#48a96a' },
  { key: 'blue', hex: '#4a86d8' },
  { key: 'purple', hex: '#9a6ce0' },
  { key: 'brown', hex: '#8a5a3b' },
];

/** Mã màu → mã hex; màu lạ hoặc để trống thì trả về rỗng để bên gọi tự chọn màu xoay vòng. */
export const colorHex = (key) => SLOT_COLORS.find((item) => item.key === key)?.hex ?? '';

/**
 * Màu lưu dưới dạng mã (white, red...) để đổi ngôn ngữ vẫn đúng.
 * Dữ liệu cũ có thể là chữ tự do → không có trong từ điển thì hiện nguyên văn.
 */
export const colorLabel = (value, t) => {
  if (!value) return '';
  const text = t(`wh.colorName.${value}`);
  return text.startsWith('wh.colorName.') ? value : text;
};
