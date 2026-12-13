import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const EVENTS = `${SUPABASE_URL}/rest/v1/events`; // 퍼널 이벤트(visit/game_start/complete)
const HEADERS = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  "Content-Type": "application/json",
};

// 퍼널 이벤트 1건 기록(visit/game_start/complete). fire-and-forget —
// 실패해도 게임 흐름엔 절대 영향 없음. keepalive로 새로고침/이탈 중에도 전송 보장.
export function logEvent(type, playerId) {
  // 로컬·프리뷰 플레이는 운영 퍼널에 집계하지 않는다.
  if (location.origin !== "https://bogle-4th-pizza-game.pages.dev") return;
  try {
    fetch(EVENTS, {
      method: "POST",
      headers: { ...HEADERS, Prefer: "return=minimal" },
      body: JSON.stringify({ player_id: playerId, type }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}
