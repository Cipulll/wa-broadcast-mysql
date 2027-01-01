const jwt = require("jsonwebtoken");

function verifyToken(req, res, next) {
  if (!process.env.JWT_SECRET) {
    console.error("JWT_SECRET belum diatur di .env");
    return res
      .status(500)
      .json({ message: "Konfigurasi server belum lengkap." });
  }

  const authHeader = req.headers["authorization"] || "";
  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res
      .status(401)
      .json({ message: "Akses ditolak. Token tidak ditemukan!" });
  }

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch (err) {
    res
      .status(403)
      .json({ message: "Token tidak valid atau sudah kadaluwarsa!" });
  }
}

module.exports = verifyToken;
