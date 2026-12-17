const crypto = require("node:crypto");
const characterHair = require("../study-character");

const AVATAR_TONES = ["navy", "blue", "mint", "purple", "orange", "rose"];

function normalizeAvatarTone(value) {
  const tone = String(value || "").trim().slice(0, 20);
  return AVATAR_TONES.includes(tone) ? tone : "navy";
}

function normalizeStoredNickname(value) {
  const nickname = String(value || "").trim().replace(/\s+/g, " ");
  return nickname.length >= 2 && nickname.length <= 10 && /^[가-힣A-Za-z0-9 ]+$/.test(nickname)
    ? nickname
    : "";
}

function maskName(value) {
  const name = String(value || "").trim().slice(0, 40);
  if (!name) return "익명";
  if (name === "나" || name.includes("○")) return name;
  if (name.length === 1) return `${name}○`;
  return `${name[0]}${"○".repeat(Math.min(2, name.length - 1))}`;
}

function avatarToneForId(studentId) {
  const hash = crypto.createHash("sha256").update(String(studentId || "")).digest();
  return AVATAR_TONES[hash[0] % AVATAR_TONES.length];
}

function getStudyCafePublicSeatAppearance(row, profile, student, bot, isMine = false) {
  return {
    name: normalizeStoredNickname(row.display_name) || normalizeStoredNickname(profile?.nickname) ||
      (isMine ? "나" : maskName(student?.name)),
    tone: bot ? normalizeAvatarTone(bot.avatar_tone) : isMine ? normalizeAvatarTone(row.avatar_tone) : avatarToneForId(row.student_id),
    hairStyle: characterHair.normalize(profile?.hair_style),
    ...(bot ? { equipment: bot.equipment } : {}),
  };
}

module.exports = { avatarToneForId, getStudyCafePublicSeatAppearance, maskName, normalizeAvatarTone, normalizeStoredNickname };
