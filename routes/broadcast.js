const express = require("express");
const router = express.Router();
const pool = require("../db");
const { client, getStatus } = require("../whatsapp");
const { formatPhoneNumber } = require("../utils/formatter");
const verifyToken = require("../middleware/auth");

router.use(verifyToken);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_TARGETS = 1000;

function currentUserId(req) {
  return req.user ? req.user.id || req.user.userId : null;
}

// 1. Buat & Jalankan Broadcast Campaign
router.post("/send", async (req, res) => {
  try {
    if (getStatus() !== "CONNECTED") {
      return res.status(400).json({ message: "WhatsApp belum terhubung!" });
    }

    const { title, message, targets } = req.body || {};
    const delaySeconds = Number(req.body?.delay_seconds ?? 5);

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 150 ||
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 5000 ||
      !Array.isArray(targets) ||
      targets.length === 0 ||
      targets.length > MAX_TARGETS ||
      !Number.isFinite(delaySeconds) ||
      delaySeconds < 0 ||
      delaySeconds > 60
    ) {
      return res.status(400).json({ message: "Data broadcast tidak valid!" });
    }

    const cleanTargets = [];
    for (const target of targets) {
      const phone = String(target?.phone || "").trim();
      if (!phone || phone.length > 20 || !formatPhoneNumber(phone)) {
        return res
          .status(400)
          .json({ message: `Nomor target tidak valid: ${phone || "(kosong)"}` });
      }
      cleanTargets.push({
        name: String(target?.name || "Customer").slice(0, 100),
        phone,
      });
    }

    const userId = currentUserId(req);
    if (!userId) {
      return res
        .status(401)
        .json({ message: "Sesi user tidak valid. Silakan login ulang." });
    }

    const [broadcastResult] = await pool.execute(
      "INSERT INTO broadcasts (user_id, title, message, total_contacts, status) VALUES (?, ?, ?, ?, ?)",
      [userId, title.trim(), message, cleanTargets.length, "PROCESSING"],
    );
    const broadcastId = broadcastResult.insertId;

    for (const target of cleanTargets) {
      const [logResult] = await pool.execute(
        "INSERT INTO broadcast_logs (broadcast_id, customer_name, phone, status) VALUES (?, ?, ?, ?)",
        [broadcastId, target.name, target.phone, "PENDING"],
      );
      target.logId = logResult.insertId;
    }

    res.json({
      message: "Broadcast campaign berhasil dibuat dan sedang diproses",
      broadcast_id: broadcastId,
    });

    processBroadcastQueue(broadcastId, message, cleanTargets, delaySeconds);
  } catch (err) {
    console.error("Error Send Broadcast:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ message: "Gagal memproses broadcast" });
    }
  }
});

// Async Worker Pengiriman Pesan Bertahap
async function processBroadcastQueue(broadcastId, rawMessage, targets, delaySeconds) {
  try {
    for (const target of targets) {
      let status = "FAILED";
      let keterangan = "";

      try {
        const formattedPhone = formatPhoneNumber(target.phone);
        if (!formattedPhone) throw new Error("Nomor telepon tidak valid");

        const parsedMessage = rawMessage
          .replace(/{name}/g, target.name || "")
          .replace(/{phone}/g, target.phone || "");

        await client.sendMessage(formattedPhone, parsedMessage);
        status = "SUCCESS";
        keterangan = "Pesan berhasil terkirim";
      } catch (err) {
        status = "FAILED";
        keterangan = err.message || "Gagal mengirim pesan";
      }

      try {
        // Update per baris log (bukan per nomor) agar nomor duplikat
        // tidak saling menimpa status.
        if (target.logId) {
          await pool.execute(
            "UPDATE broadcast_logs SET status = ?, keterangan = ?, sent_at = NOW() WHERE id = ?",
            [status, keterangan, target.logId],
          );
        } else {
          await pool.execute(
            "UPDATE broadcast_logs SET status = ?, keterangan = ?, sent_at = NOW() WHERE broadcast_id = ? AND phone = ? AND status = 'PENDING' LIMIT 1",
            [status, keterangan, broadcastId, target.phone],
          );
        }
      } catch (err) {
        console.error("Gagal update log broadcast:", err.message);
      }

      await sleep(delaySeconds * 1000);
    }
  } finally {
    try {
      await pool.execute(
        "UPDATE broadcasts SET status = 'COMPLETED' WHERE id = ?",
        [broadcastId],
      );
    } catch (err) {
      console.error("Gagal menyelesaikan broadcast:", err.message);
    }
  }
}

// 2. Riwayat Broadcast milik user yang login
router.get("/history", async (req, res) => {
  try {
    const userId = currentUserId(req);
    if (!userId) return res.status(401).json({ message: "Sesi tidak valid" });

    const [rows] = await pool.execute(
      "SELECT * FROM broadcasts WHERE user_id = ? ORDER BY id DESC",
      [userId],
    );
    res.json({ data: rows });
  } catch (err) {
    console.error("Error History Broadcast:", err.message);
    res.status(500).json({ message: "Gagal memuat riwayat broadcast" });
  }
});

// 3. Detail Broadcast & Logs (hanya milik user yang login)
router.get("/detail/:id", async (req, res) => {
  try {
    const [broadcast] = await pool.execute(
      "SELECT * FROM broadcasts WHERE id = ? AND user_id = ?",
      [req.params.id, currentUserId(req)],
    );
    if (broadcast.length === 0) {
      return res.status(404).json({ message: "Broadcast tidak ditemukan!" });
    }

    const [logs] = await pool.execute(
      "SELECT * FROM broadcast_logs WHERE broadcast_id = ? ORDER BY id",
      [req.params.id],
    );
    res.json({ broadcast: broadcast[0], logs });
  } catch (err) {
    console.error("Error Detail Broadcast:", err.message);
    res.status(500).json({ message: "Gagal memuat detail broadcast" });
  }
});

// 4. Retry Failed (hanya broadcast milik user yang login)
router.post("/retry-failed/:id", async (req, res) => {
  try {
    const broadcastId = req.params.id;

    const [broadcast] = await pool.execute(
      "SELECT * FROM broadcasts WHERE id = ? AND user_id = ?",
      [broadcastId, currentUserId(req)],
    );
    if (broadcast.length === 0) {
      return res.status(404).json({ message: "Broadcast tidak ditemukan!" });
    }
    if (getStatus() !== "CONNECTED") {
      return res.status(400).json({ message: "WhatsApp belum terhubung!" });
    }

    const [failedLogs] = await pool.execute(
      "SELECT * FROM broadcast_logs WHERE broadcast_id = ? AND status = 'FAILED'",
      [broadcastId],
    );
    if (failedLogs.length === 0) {
      return res
        .status(400)
        .json({ message: "Tidak ada pesan gagal yang perlu dikirim ulang" });
    }

    res.json({
      message: `Memulai pengiriman ulang untuk ${failedLogs.length} pesan gagal`,
    });

    const failedTargets = failedLogs.map((l) => ({
      logId: l.id,
      name: l.customer_name,
      phone: l.phone,
    }));
    processBroadcastQueue(broadcastId, broadcast[0].message, failedTargets, 5);
  } catch (err) {
    console.error("Error Retry Broadcast:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ message: "Gagal mengirim ulang broadcast" });
    }
  }
});

module.exports = router;
