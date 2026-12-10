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

/**
 * Màu lưu dưới dạng mã (white, red...) để đổi ngôn ngữ vẫn đúng.
 * Dữ liệu cũ có thể là chữ tự do → không có trong từ điển thì hiện nguyên văn.
 */
export const colorLabel = (value, t) => {
  if (!value) return '';
  const text = t(`wh.colorName.${value}`);
  return text.startsWith('wh.colorName.') ? value : text;
};
