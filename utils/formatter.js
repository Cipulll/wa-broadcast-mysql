/**
 * Memformat nomor HP menjadi format standar whatsapp-web.js
 * (contoh: 628123456789@c.us). Mengembalikan "" jika nomor tidak valid.
 * @param {string} phone - Nomor telepon mentah
 * @returns {string} Nomor telepon terformat, atau "" bila tidak valid
 */
function formatPhoneNumber(phone) {
  if (!phone) return "";

  let cleaned = String(phone).replace(/\D/g, "");
  if (!cleaned) return "";

  if (cleaned.startsWith("0")) {
    cleaned = "62" + cleaned.slice(1);
  } else if (cleaned.startsWith("8")) {
    cleaned = "62" + cleaned;
  }

  // Nomor Indonesia/internasional yang masuk akal: 9-15 digit.
  if (!/^\d{9,15}$/.test(cleaned)) return "";

  return `${cleaned}@c.us`;
}

module.exports = { formatPhoneNumber };
