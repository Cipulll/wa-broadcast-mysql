const express = require("express");
const router = express.Router();
const pool = require("../db");
const verifyToken = require("../middleware/auth");
const { formatPhoneNumber } = require("../utils/formatter");
const multer = require("multer");
const csv = require("csv-parser");
const fs = require("fs");

router.use(verifyToken);

const MAX_IMPORT_ROWS = 1000;
const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const isCsv =
      /\.csv$/i.test(file.originalname || "") ||
      ["text/csv", "application/vnd.ms-excel", "text/plain"].includes(
        file.mimetype,
      );
    cb(isCsv ? null : new Error("File harus berformat CSV"), isCsv);
  },
});

// 1. TAMBAH KONTAK MANUAL
router.post("/", async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const phone = String(req.body?.phone || "").trim();
  if (!name || name.length > 100 || !phone) {
    return res.status(400).json({ message: "Nama dan Nomor HP wajib diisi!" });
  }
  if (!req.user || !req.user.id) {
    return res
      .status(401)
      .json({ message: "Sesi tidak valid, silakan login ulang." });
  }

  const formattedPhone = formatPhoneNumber(phone);
  if (!formattedPhone) {
    return res.status(400).json({ message: "Nomor HP tidak valid!" });
  }

  try {
    const [result] = await pool.execute(
      "INSERT INTO contacts (user_id, name, phone) VALUES (?, ?, ?)",
      [req.user.id, name, formattedPhone],
    );
    res
      .status(201)
      .json({ message: "Kontak berhasil disimpan", id: result.insertId });
  } catch (err) {
    console.error("Error Tambah Kontak:", err.message);
    res.status(500).json({ message: "Gagal menyimpan kontak" });
  }
});

// 2. DAFTAR KONTAK USER
router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT * FROM contacts WHERE user_id = ? ORDER BY id DESC",
      [req.user.id],
    );
    res.json({ data: rows });
  } catch (err) {
    console.error("Error Get Kontak:", err.message);
    res.status(500).json({ message: "Gagal memuat kontak" });
  }
});

// 3. HAPUS KONTAK
router.delete("/:id", async (req, res) => {
  try {
    const [result] = await pool.execute(
      "DELETE FROM contacts WHERE id = ? AND user_id = ?",
      [req.params.id, req.user.id],
    );
    if (result.affectedRows === 0) {
      return res
        .status(404)
        .json({ message: "Kontak tidak ditemukan atau bukan milik Anda" });
    }
    res.json({ message: "Kontak berhasil dihapus" });
  } catch (err) {
    console.error("Error Hapus Kontak:", err.message);
    res.status(500).json({ message: "Gagal menghapus kontak" });
  }
});

// 4. IMPORT KONTAK VIA CSV (header: name,phone — maks 1 MB / 1000 baris)
router.post("/import", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "File CSV wajib diunggah!" });
  }

  const results = [];
  let streamError = null;

  await new Promise((resolve) => {
    fs.createReadStream(req.file.path)
      .pipe(csv())
      .on("data", (data) => {
        if (results.length <= MAX_IMPORT_ROWS) results.push(data);
      })
      .on("error", (err) => {
        streamError = err;
        resolve();
      })
      .on("end", resolve);
  });

  try {
    if (streamError) throw streamError;
    if (results.length > MAX_IMPORT_ROWS) {
      return res.status(400).json({
        message: `File CSV melebihi batas ${MAX_IMPORT_ROWS} baris`,
      });
    }

    let count = 0;
    let skipped = 0;
    for (const row of results) {
      const name = String(row.name || row.Nama || row.NAMA || "").trim();
      const phone = String(
        row.phone || row.Phone || row.Nomor || row.NOMOR || "",
      ).trim();
      const formattedPhone = formatPhoneNumber(phone);

      if (!name || name.length > 100 || !formattedPhone) {
        skipped++;
        continue;
      }
      await pool.execute(
        "INSERT INTO contacts (user_id, name, phone) VALUES (?, ?, ?)",
        [req.user.id, name, formattedPhone],
      );
      count++;
    }

    res.json({
      message: `Berhasil mengimpor ${count} kontak.${skipped ? ` ${skipped} baris dilewati (tidak valid).` : ""}`,
    });
  } catch (err) {
    console.error("Error Import Kontak:", err.message);
    res.status(500).json({ message: "Gagal mengimpor kontak" });
  } finally {
    fs.promises.unlink(req.file.path).catch(() => {});
  }
});

// Error upload (ukuran/format file) sebagai JSON, bukan halaman HTML Express
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || err.message?.includes("CSV")) {
    return res.status(400).json({ message: err.message });
  }
  next(err);
});

module.exports = router;
