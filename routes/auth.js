const express = require("express");
const router = express.Router();
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const pool = require("../db");
const verifyToken = require("../middleware/auth");

// Register
router.post("/register", async (req, res) => {
  try {
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");
    if (!username || username.length > 50 || !password) {
      return res
        .status(400)
        .json({ message: "Username dan Password wajib diisi" });
    }
    if (password.length < 8) {
      return res
        .status(400)
        .json({ message: "Password minimal 8 karakter" });
    }

    const [existingUser] = await pool.execute(
      "SELECT id FROM users WHERE username = ?",
      [username],
    );
    if (existingUser.length > 0) {
      return res.status(400).json({ message: "Username sudah terdaftar!" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      "INSERT INTO users (username, password) VALUES (?, ?)",
      [username, hashedPassword],
    );

    res
      .status(201)
      .json({ message: "User berhasil dibuat", userId: result.insertId });
  } catch (err) {
    console.error("Error Register:", err.message);
    res.status(500).json({ message: "Gagal mendaftarkan user." });
  }
});

// Login
router.post("/login", async (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  if (!username || !password) {
    return res
      .status(400)
      .json({ message: "Username dan Password wajib diisi" });
  }
  if (!process.env.JWT_SECRET) {
    console.error("JWT_SECRET belum diatur di .env");
    return res
      .status(500)
      .json({ message: "Konfigurasi server belum lengkap." });
  }

  try {
    const [users] = await pool.execute(
      "SELECT * FROM users WHERE username = ?",
      [username],
    );
    const user = users[0];
    const validPassword =
      user && (await bcrypt.compare(password, user.password));
    if (!validPassword) {
      return res
        .status(401)
        .json({ message: "Username atau password salah" });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username },
      process.env.JWT_SECRET,
      { expiresIn: "1d" },
    );

    res.json({ message: "Login berhasil", token });
  } catch (err) {
    console.error("Error Login:", err.message);
    res.status(500).json({ message: "Gagal login." });
  }
});

// Logout (JWT stateless: token dihapus di sisi client)
router.post("/logout", verifyToken, (req, res) => {
  res.json({ message: "Logout berhasil. Silakan hapus token dari client." });
});

module.exports = router;
